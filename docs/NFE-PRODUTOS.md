# NF-e de produtos e mercadorias — São Paulo e Santa Catarina

## Estado desta entrega

O módulo prepara NF-e modelo 55, assina XML com A1 no cofre, valida o XSD oficial PL 010h v1.03, consulta autorização, transmite uma única tentativa quando liberado e gera XML processado e DANFE em PDF. Inclui cancelamento, CC-e e inutilização. Os testes automatizados usam certificados efêmeros e respostas sintéticas. **Ainda não houve homologação externa de NF-e de produtos com o A1 de uma empresa real.** Não apresentar a implementação local como credenciamento ou emissão fiscal comprovada.

A prioridade atual é São Paulo. Santa Catarina continua implementada para futura homologação de Piçarras. A empresa Daniel foi escolhida para o primeiro teste em SP; o responsável confirmou que ainda não possui IE. Sua homologação de mercadorias depende da regularização cadastral. O cadastro de 46.869.845/0001-19 foi consultado em 02/12/2026: ainda não possui A1, UF/município, IE, regime ou endereço completos. Nenhum desses dados foi presumido ou alterado por esta entrega.

## Uso no sistema

1. Abrir **Notas fiscais → Nota de produto (NF-e / DANFE)**. O endereço antigo `#nfe-produtos` continua funcionando.
2. Selecionar **Homologação · testes** ou **Produção · revisar liberação**. Mudar de ambiente fecha a preparação anterior e carrega outro histórico.
3. Conferir **Preparação da empresa**: CNPJ, UF/município reais, endereço, CEP, IE, regime e A1 vigente. Em Certificados, **Testar conexão NF-e (homologação)** consulta apenas o serviço da UF; retorno 107 significa serviço em operação, não habilitação do contribuinte.
4. Preparar a nota pelo formulário ou importar XML NF-e 4.00 ainda não assinado, revisado pelo responsável fiscal. O XML precisa pertencer à empresa e ao cliente selecionados e ao ambiente da tela. Não há conversão de XML de teste em nota de produção.
5. Revisar cliente, operação, produtos, tributos, total, série/número e chave. Baixar a prévia do DANFE e XML. **Preparar e assinar não transmitem.**
6. Assinar com o A1 da própria empresa. O worker verifica titularidade, cadeia, assinatura e XSD. A senha e a chave privada não chegam ao navegador.
7. Somente com as liberações descritas abaixo, conferir novamente e confirmar individualmente o envio. Em resultado incerto, usar **Consultar resultado · sem reenviar**. Não criar outra nota para resolver um timeout.
8. Após autorização validada, baixar o XML processado e o DANFE. Uma prévia nunca é apresentada como autorizada. Cancelamento preserva os arquivos originais e marca o DANFE como cancelado.

## Escopo do formulário e da importação

O formulário calcula quantidades de até quatro casas e preço unitário em centavos, com arredondamento por item e sem ponto flutuante. Atende vendas internas de Simples/MEI em 2026, CFOP 5101/5102, CSOSN 102/103/300/400 (MEI: 102), PIS/COFINS NT, sem crédito, ST, IPI, descontos ou frete. Os códigos são informados explicitamente, sem inferir enquadramento.

Em produção, a **série e o próximo número livre** devem ser confirmados com a contabilidade, considerando outros emissores. O número não é presumido como 1. A forma de pagamento fiscal também é obrigatória: dinheiro, boleto, depósito, PIX dinâmico, transferência/PIX estático ou sem pagamento. Informar boleto ou PIX no XML **não gera cobrança bancária**. O teste permanece com tPag=90 e destinatário identificado pela expressão oficial de homologação.

Outros regimes, períodos (inclusive 2027), operações interestaduais e grupos tributários exigem **Importar XML revisado**. O módulo preserva os grupos fiscais do arquivo e os valida contra o XSD; não calcula impostos omitidos nem escolhe alíquotas ou classificação tributária. Produtos do catálogo fora do escopo simplificado direcionam à importação, sem descartar IBS/CBS/ST silenciosamente. Não afirmar que existe cálculo tributário universal.

Não estão implementados contingência, entrada/devolução/complementar, DANFE paisagem, NFC-e modelo 65/PAF, ou atualização automática de estoque/financeiro a partir da autorização. Outras UFs além de SP e SC permanecem bloqueadas.

## Liberação e credenciamento

As permissões de NF-e são **independentes das permissões de NFS-e**. A1 válido e credenciamento no Portal Nacional de serviços não substituem IE e credenciamento para mercadorias na SEFAZ estadual.

Em **Empresas assinantes → NF-e de produtos** (ou **NF-e da minha empresa** para a conta proprietária), somente a proprietária da plataforma pode registrar ou revogar a liberação. O servidor exige cadastro completo, A1 vigente, empresa ativa e uma NF-e autorizada (ou posteriormente cancelada) em homologação, do mesmo CNPJ e UF. O operador seleciona a autorização, registra a referência da conferência com o contador e confirma credenciamento, aplicabilidade de PAF/NFC-e e revisão fiscal. Isso é uma declaração auditada do responsável, não uma consulta automática ao credenciamento da SEFAZ. O sistema não possui permissão de produção inicial por padrão.

O envio exige simultaneamente:

- `NFE_PRODUCTION_ENABLED=true` no servidor;
- liberação específica e vigente em `NfeProductionRelease`;
- empresa ativa e A1 vigente do CNPJ;
- versão atual do documento e do A1;
- XML assinado e validado de produção;
- confirmação exclusiva `confirmProduction=true` do documento/evento.

O cofre também verifica o bloqueio geral no worker antes de qualquer requisição produtiva. A autorização de homologação nunca habilita produção sozinha. Revogar a liberação impede novas primeiras transmissões; a consulta de uma tentativa anterior continua disponível quando o transporte está habilitado.

**Nesta publicação conservar `NFE_HOMOLOGATION_ENABLED=false` e `NFE_PRODUCTION_ENABLED=false`.** Não foi registrada liberação para nenhuma empresa nem transmitida nota nesta tarefa. Habilitar testes externos somente quando o responsável fornecer o cadastro/A1 e estiver pronto para conferir uma operação de homologação. Produção permanece bloqueada até a homologação real e confirmação do credenciamento.

## Endereços e proteção de ambiente

Os destinos são fixos e selecionados pelo servidor a partir da UF do emitente/chave, nunca por URL enviada pelo navegador:

| UF | Homologação | Produção |
| --- | --- | --- |
| SP (35) | `homologacao.nfe.fazenda.sp.gov.br` | `nfe.fazenda.sp.gov.br` |
| SC (42) | `nfe-homologacao.svrs.rs.gov.br` | `nfe.svrs.rs.gov.br` |

Em SP, os caminhos são `/ws/nfeautorizacao4.asmx`, `/ws/nfeconsultaprotocolo4.asmx`, `/ws/nferecepcaoevento4.asmx`, `/ws/nfeinutilizacao4.asmx` e, só em testes, `/ws/nfestatusservico4.asmx`. SC conserva os caminhos SVRS registrados na implementação anterior. SOAP 1.2, mTLS, validação do servidor, timeout de 20 segundos e ausência de redirecionamento. A consulta de status é separada e não envia XML de NF-e.

Rotas `/api/nfe-homologation` fixam tpAmb=2; `/api/nfe-production` fixam tpAmb=1. Corpo de preparação não aceita ambiente. Todas as leituras e downloads filtram empresa **e ambiente**. OWNER prepara/assina/transmite; perfis de consulta leem e baixam os documentos permitidos. Clientes e relações são vinculados ao tenant da sessão. Mutações exigem HTTPS/origem válida e têm limites e auditoria.

As tabelas conservam os nomes históricos `NfeHomologationDocument/Action`, com ambiente obrigatório e imutável no banco. A unicidade por empresa/ambiente/série/número e por chave permite separar as numerações. A FK composta de eventos impede associar uma ação de produção a uma nota de teste. A migração não converte registros existentes nem altera dados de empresas.

Antes de qualquer autorização há consulta da chave e reserva durável de uma única primeira tentativa. Timeout, duplicidade e retorno ambíguo levam à conciliação sem novo POST. Autorização exige ambiente, chave, digest, assinatura e protocolo correspondentes, além do XSD do nfeProc. DANFE autorizado de produção só perde a marca de prévia depois dessa validação; não basta existir um campo de protocolo. XMLs e PDFs não usam conversores externos.

Cancelamento/CC-e preservam o XML original, conferem os limites e a sequência e recuperam somente o evento correspondente à tentativa original. Inutilização reserva a faixa no ambiente correto; resultado ambíguo permanece pendente de conferência no portal, sem reenvio ou protocolo inventado.

## Validação e publicação

Aplicar as migrações aditivas `..._nfe_production` e `..._nfe_sp`, gerar Prisma e construir a API/web. Os registros antigos permanecem em homologação. Não mudar chaves do cofre, flags da NFS-e ou agendamentos existentes.

Os testes cobrem assinaturas reais com certificados sintéticos, XSD oficial, SP/SC e os dois ambientes, destinos fixos, separação de numeração/tenants, liberação/revogação, timeout sem reenvio, recuperação, cancelamento, CC-e, inutilização e DANFE. O teste integrado de produção é totalmente local, com rede fiscal simulada. Executar `npm test`, `npm run test:db` com banco isolado, `npm run build` e conferir as telas em desktop/celular e os PDFs renderizados. Nenhum teste local comprova homologação externa.

## Fontes oficiais

- [SEFAZ-SP: credenciamento voluntário e acesso a homologação](https://portal.fazenda.sp.gov.br/servicos/nfe/Paginas/PaginaGuiaDoUsuario.aspx).
- [Relação oficial de serviços NF-e, SP e SVRS](https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos).
- [SC: Portaria SEF 048/2010 e credenciamento no SAT](https://legislacao.sef.sc.gov.br/html/portarias/2010/port_10_048.htm).
- [MOC: autorização](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/NFeAutorizacao.html).
- [SVRS: manuais e notas técnicas do DANFE](https://dfe-portal.svrs.rs.gov.br/NFe/Documentos).
- XSD oficial e procedência: `apps/api/fiscal-schemas/nfe-010h-v1.03/SOURCE.md`.
