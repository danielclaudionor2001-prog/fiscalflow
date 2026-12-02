import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";

export const invoiceMonth = z.string().regex(/^20\d{2}-(?:0[1-9]|1[0-2])$/);
function monthStart(year: number, month: number) {
  const target = Date.UTC(year, month, 1), formatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
  let instant = target + 3 * 3600_000;
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    instant += target - Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  }
  return new Date(instant);
}
export function emissionMonthFilter(value?: string) {
  if (!value) return {};
  const [year, month] = invoiceMonth.parse(value).split("-").map(Number);
  // Civil month boundaries in Brasília, including historical daylight saving.
  const range = { gte: monthStart(year, month - 1), lt: monthStart(year, month) };
  return { OR: [{ authorizedAt: range }, { authorizedAt: null, createdAt: range }] };
}

export async function serviceMonthFolders(prisma: PrismaClient, organizationId: string, customerId?: string) {
  const items = await prisma.$queryRaw<{ month: string; count: bigint; amount: Prisma.Decimal }[]>`
    SELECT TO_CHAR(COALESCE(i."authorizedAt", i."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS month,
      COUNT(*) AS count, SUM(i."amount") AS amount
    FROM "Invoice" i JOIN "Organization" o ON o.id = i."organizationId"
    WHERE i."organizationId" = ${organizationId} AND i."discardedAt" IS NULL AND o."archivedAt" IS NULL
      ${customerId ? Prisma.sql`AND i."customerId" = ${customerId}` : Prisma.sql`AND i.status IN ('AUTHORIZED','CANCEL_REQUESTED','CANCELLED')`}
    GROUP BY month ORDER BY month DESC LIMIT 1200`;
  return items.map(row => ({ month: row.month, count: Number(row.count), amount: row.amount.toFixed(2) }));
}

export async function productMonthFolders(prisma: PrismaClient, organizationId: string, environment: string) {
  const items = await prisma.$queryRaw<{ month: string; count: bigint }[]>`
    SELECT TO_CHAR(COALESCE("authorizedAt", "createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS month,
      COUNT(*) AS count FROM "NfeHomologationDocument"
    WHERE "organizationId" = ${organizationId} AND environment = ${environment}
    GROUP BY month ORDER BY month DESC LIMIT 1200`;
  return items.map(row => ({ month: row.month, count: Number(row.count) }));
}
