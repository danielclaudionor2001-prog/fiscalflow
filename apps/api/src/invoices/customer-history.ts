import type { InvoiceStatus, PrismaClient } from "@prisma/client";
import express from "express";
import { z } from "zod";
import { authorize } from "../auth/sessions.ts";
import { accessKeyPattern, dpsIdPattern, readAuthorizedNfsePrint, readLocalDpsSummary } from "../fiscal/documents.ts";
import { FiscalError } from "../fiscal/errors.ts";
import { asyncRoute, parseInput, RequestError } from "../http.ts";
import { tenantActor } from "../registrations/catalog.ts";
import { pagination, recordId } from "../registrations/input.ts";
import { danfsePdf } from "./danfse-pdf.ts";
import { dpsConferencePdf } from "./dps-pdf.ts";

import { emissionMonthFilter, invoiceMonth, serviceMonthFolders } from "./month-folders.ts";

const historyQuery = pagination.extend({ month: invoiceMonth.optional() });
const dpsIdInput = z.string().regex(dpsIdPattern);
const issuedStatuses = ["AUTHORIZED", "CANCEL_REQUESTED", "CANCELLED"] satisfies InvoiceStatus[];

function visibleInvoices(organizationId: string, customerId?: string, includeArchivedCustomers = false) {
  return {
    organizationId, customerId, discardedAt: null,
    ...(includeArchivedCustomers ? {} : { customer: { archivedAt: null } }),
    organization: { archivedAt: null },
  };
}

export function createInvoiceHistoryRouter(prisma: PrismaClient, cookieName: string) {
  const router = express.Router();
  const read = authorize(prisma, cookieName);

  router.get("/invoices/issued/months", read, asyncRoute(async (_req, res) => {
    res.set("Cache-Control", "no-store").json({ items: await serviceMonthFolders(prisma, tenantActor(res).organizationId) });
  }));
  router.get("/customers/:id/invoices/months", read, asyncRoute(async (req, res) => {
    const customerId = parseInput(recordId, req.params.id), { organizationId } = tenantActor(res);
    if (!await prisma.customer.count({ where: { id: customerId, organizationId, archivedAt: null } })) throw new RequestError(404, "customer-unavailable");
    res.set("Cache-Control", "no-store").json({ items: await serviceMonthFolders(prisma, organizationId, customerId) });
  }));

  router.get("/invoices/issued", read, asyncRoute(async (req, res) => {
    const { page, limit, month } = parseInput(historyQuery, req.query);
    const { organizationId } = tenantActor(res);
    const scope = { ...visibleInvoices(organizationId, undefined, true), status: { in: issuedStatuses }, ...emissionMonthFilter(month) };
    const rows = await prisma.invoice.findMany({
      where: scope,
      orderBy: [{ authorizedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit + 1,
      select: {
        id: true, status: true, serviceDescription: true, amount: true, createdAt: true, authorizedAt: true,
        accessKey: true, customerId: true, customer: { select: { name: true } },
      },
    });
    const pageRows = rows.slice(0, limit);
    const withXml = pageRows.length ? await prisma.invoice.findMany({
      where: { ...scope, id: { in: pageRows.map(({ id }) => id) }, AND: [{ xmlResponse: { not: null } }, { xmlResponse: { not: "" } }] },
      select: { id: true },
    }) : [];
    const xmlIds = new Set(withXml.map(({ id }) => id));
    res.set("Cache-Control", "no-store").json({
      items: pageRows.map(({ amount, authorizedAt, createdAt, customer, accessKey, ...row }) => ({
        ...row, customerName: customer.name, date: authorizedAt ?? createdAt, amount: amount.toFixed(2),
        accessKey: accessKey && accessKeyPattern.test(accessKey) ? accessKey : null,
        hasXml: xmlIds.has(row.id),
      })),
      hasNext: rows.length > limit,
    });
  }));

  router.get("/customers/:id/invoices", read, asyncRoute(async (req, res) => {
    const customerId = parseInput(recordId, req.params.id);
    const { page, limit, month } = parseInput(historyQuery, req.query);
    const { organizationId } = tenantActor(res);
    const customer = await prisma.customer.findUnique({
      where: { id: customerId, organizationId, archivedAt: null, organization: { archivedAt: null } },
      select: { name: true },
    });
    if (!customer) throw new RequestError(404, "customer-unavailable");
    const rows = await prisma.invoice.findMany({
      where: { ...visibleInvoices(organizationId, customerId), ...emissionMonthFilter(month) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit + 1,
      select: {
        id: true, status: true, serviceDescription: true, amount: true, createdAt: true, updatedAt: true,
        authorizedAt: true, accessKey: true, xmlResponse: true,
        preparedDps: {
          where: { organizationId, environment: "HOMOLOGATION" },
          orderBy: [{ preparedAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { id: true, invoiceVersion: true },
        },
      },
    });
    res.json({
      customer,
      items: rows.slice(0, limit).map((row) => {
        const prepared = row.preparedDps[0];
        const dpsId = row.status === "DRAFT" && prepared?.invoiceVersion.getTime() === row.updatedAt.getTime()
          ? prepared.id : null;
        const hasAuthorizedNote = issuedStatuses.some((status) => status === row.status);
        return {
          id: row.id, status: row.status, serviceDescription: row.serviceDescription, amount: row.amount.toFixed(2),
          date: row.authorizedAt ?? row.createdAt, dpsId,
          accessKey: hasAuthorizedNote && row.accessKey && accessKeyPattern.test(row.accessKey) ? row.accessKey : null,
          ...(hasAuthorizedNote && row.xmlResponse && { hasXml: true }),
        };
      }),
      hasNext: rows.length > limit,
    });
  }));

  router.get("/customers/:id/invoices/:invoiceId/nfse.:format", read, asyncRoute(async (req, res) => {
    const format = req.params.format;
    if (format !== "xml" && format !== "pdf") throw new RequestError(404, "not-found");
    const customerId = parseInput(recordId, req.params.id);
    const id = parseInput(recordId, req.params.invoiceId);
    const { organizationId } = tenantActor(res);
    const invoice = await prisma.invoice.findUnique({
      where: { id, ...visibleInvoices(organizationId, customerId, true), status: { in: issuedStatuses } },
      select: { accessKey: true, xmlResponse: true, status: true, organization: { select: { cnpj: true } } },
    });
    if (!invoice?.xmlResponse || !invoice.accessKey || !accessKeyPattern.test(invoice.accessKey)) {
      throw new RequestError(404, format === "pdf" ? "danfse-unavailable" : "nfse-xml-unavailable");
    }
    res.set("Cache-Control", "no-store");
    if (format === "xml") {
      res.attachment("nfse-" + invoice.accessKey + ".xml").type("application/xml").send(invoice.xmlResponse);
      return;
    }
    const cnpj = invoice.organization.cnpj?.replace(/[./-]/g, "").toUpperCase();
    if (!cnpj) throw new RequestError(404, "danfse-unavailable");
    try {
      const data = readAuthorizedNfsePrint(Buffer.from(invoice.xmlResponse), invoice.accessKey, cnpj);
      const pdf = await danfsePdf(data, invoice.status === "CANCELLED");
      res.attachment("danfse-" + invoice.accessKey + ".pdf").type("application/pdf").send(pdf);
    } catch (error) {
      if (error instanceof FiscalError) throw new RequestError(422, "danfse-unavailable");
      throw error;
    }
  }));

  router.get("/customers/:id/invoices/dps/:dpsId.pdf", read, asyncRoute(async (req, res) => {
    const customerId = parseInput(recordId, req.params.id);
    const dpsId = parseInput(dpsIdInput, req.params.dpsId);
    const { organizationId } = tenantActor(res);
    const prepared = await prisma.preparedDps.findUnique({
      where: {
        organizationId_environment_id: { organizationId, environment: "HOMOLOGATION", id: dpsId },
        invoice: { ...visibleInvoices(organizationId, customerId), status: "DRAFT" },
      },
      select: {
        signedXml: true, preparedAt: true, invoiceVersion: true,
        invoice: { select: { updatedAt: true, organization: { select: { legalName: true } } } },
      },
    });
    if (!prepared || prepared.invoiceVersion.getTime() !== prepared.invoice.updatedAt.getTime()) {
      throw new RequestError(404, "dps-pdf-unavailable");
    }
    const data = readLocalDpsSummary(Buffer.from(prepared.signedXml));
    if (data.id !== dpsId) throw new RequestError(404, "dps-pdf-unavailable");
    const pdf = await dpsConferencePdf(data, prepared.preparedAt, prepared.invoice.organization.legalName);
    res.attachment("dps-teste-" + dpsId + ".pdf").send(pdf);
  }));
  return router;
}
