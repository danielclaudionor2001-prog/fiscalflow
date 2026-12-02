# Fiscal Floow

SaaS multiempresa para gestão e emissão de NFS-e Nacional. O painel exige autenticação e permite gerenciar organizações, clientes, serviços, notas avulsas, recorrências e certificados por empresa. O painel prepara e assina DPS de produção restrita. O envio de teste pode ser habilitado por configuração.

## NF-e de produtos · SP e SC

Todas as empresas encontram **Nota de serviço (NFS-e)** e **Nota de produto (NF-e / DANFE)** em **Notas fiscais**. A seleção respeita os papéis existentes: criação de rascunhos de serviço por OWNER/ADMIN/OPERATOR, consulta pelos demais; preparação/assinatura de NF-e somente por OWNER. A presença das opções não concede permissão nem habilita uma UF ou ambiente fiscal. O atalho do painel abre essa seleção, e o endereço anterior `#nfe-produtos` continua funcionando.

A área **Notas fiscais → Nota de produto** prepara NF-e 55 para São Paulo e Santa Catarina, assina no cofre A1 e gera XML e DANFE em PDF. Homologação e produção possuem rotas, histórico, numeração, validação e destinos oficiais separados. Cancelamento, CC-e e inutilização usam o mesmo isolamento. O formulário atende vendas internas simples de Simples/MEI em 2026; outras operações e períodos exigem importação de XML revisado, sem cálculo automático de tributos fora desse escopo. Os dois envios permanecem desligados (`NFE_HOMOLOGATION_ENABLED=false`, `NFE_PRODUCTION_ENABLED=false`). Produção requer ainda homologação autorizada da própria empresa, conferência do credenciamento e liberação auditada pela proprietária da plataforma em Empresas assinantes. A implementação passou em testes locais; o teste externo com A1 real na SEFAZ ainda está pendente. Consulte o [escopo e passo a passo](docs/NFE-PRODUTOS.md).

**Preparação da empresa**, na área de produtos, confere cadastro e validade do A1 sem contatar a SEFAZ; credenciamento e enquadramento em PAF-NFC-e permanecem não verificados. O catálogo preenche produtos compatíveis com o formulário simplificado; perfis tributários fora do escopo exigem XML revisado, sem descartar IBS/CBS ou inventar alíquotas. A revisão mostra os tributos presentes no XML. **Eventos de homologação** prepara, assina e acompanha cancelamento, CC-e e inutilização de números de teste, com XML, auditoria e proteção contra repetição. O mesmo bloqueio de envio protege notas e eventos; produção permanece indisponível.

## Assistente e pastas mensais

**Notas fiscais** e os históricos dos clientes oferecem pastas por mês, com filtros de ano, contagens de todo o histórico e separação dos ambientes de NF-e. O menu **Assistente de IA** recebe texto ou ditado e prepara notas de serviço, orçamentos, ordens de serviço e cadastro de cliente para confirmação humana. Não transmite notas, gera cobranças ou amplia permissões por comando. A proprietária configura a conexão OpenAI no campo seguro; sem chave, o recurso mostra a pendência e não faz chamadas pagas. Consulte [configuração, limites e validação](docs/ASSISTENTE-E-PASTAS.md).

## Guia do cliente

Em **Recorrências → Emitir mensalidades deste mês**, o proprietário confere um lote de NFS-e reais da competência atual, com descrições e dados fiscais reutilizáveis. Somente mensalidades prontas são enfileiradas após a autorização expressa; modernizações e pendências ficam de fora. A conferência avisa sobre possíveis notas manuais duplicadas e não recria execuções já registradas. A autorização do lote vale só para o mês exibido e preserva as configurações futuras de cada contrato. O painel distingue fila, confirmação pendente, autorização e rejeição da SEFIN.

**Emitir modernizações deste mês** oferece uma conferência separada dos contratos de modernização, com os mesmos controles de autorização, dados fiscais e duplicidade. O tipo `MODERNIZACAO` e a descrição de cada contrato são preservados. A emissão desse lote não ativa meses seguintes nem gera boletos; os valores de serviços precisam estar conferidos antes da autorização.

Em **Ativar mensalidades a partir do próximo mês**, o proprietário confere e autoriza as programações de produção em conjunto. A primeira emissão fica no dia 1 do mês seguinte, às 8h de Brasília, com competência do mês da emissão. A prévia mostra a descrição de cada contrato, incluindo a referência automática ao mês anterior quando configurada. A ativação não cria notas, não transmite DPS e preserva as emissões já realizadas. O A1 deve estar válido também na primeira data programada; mudanças nos dados fiscais exigem nova autorização.

O [Guia do Cliente do Fiscal Floow (PDF)](docs/Guia-do-Cliente-Fiscal-Floow.pdf) explica o primeiro acesso e as rotinas do painel com capturas da empresa de demonstração.

## Página de apresentação

Visitantes sem sessão encontram a apresentação pública na raiz do site, com o logotipo Fiscal Floow, recursos, etapas de uso e dúvidas frequentes. O botão **Entrar**, no topo, abre `#entrar`. Convites de primeiro acesso e links de orçamento continuam com seus fluxos próprios; usuários autenticados acessam o painel. A página adapta-se a telas menores e respeita a preferência de movimento reduzido, sem rastreadores externos.

## Requisitos

- Node.js 22.18+ na linha 22 ou Node.js 24 LTS
- npm 10+
- Docker Desktop ou Docker Engine com Docker Compose e suporte a `up --wait` para subir PostgreSQL e Redis

## Executar localmente

Na raiz do projeto, use o PowerShell para criar o arquivo de ambiente local se ele ainda não existir.

```powershell
if (!(Test-Path apps/api/.env)) {
  Copy-Item apps/api/.env.example apps/api/.env
}
```

Em Linux ou macOS, use `test -f apps/api/.env || cp apps/api/.env.example apps/api/.env`. O exemplo usa credenciais descartáveis para desenvolvimento. Se trocar a senha, ajuste `POSTGRES_PASSWORD` e a senha em `DATABASE_URL`, usando codificação de URL quando necessário. No PowerShell, use `npm.cmd` nos comandos abaixo se a política de execução bloquear `npm.ps1`.

```sh
npm ci
docker compose --env-file apps/api/.env up --wait
npm run db:generate
npm run db:deploy
```

O Compose publica PostgreSQL em `127.0.0.1:5432` e Redis em `127.0.0.1:6379`, com volumes persistentes e health checks. As credenciais de inicialização do PostgreSQL valem para volumes novos. Para reaproveitar um volume do scaffold, ajuste a URL às credenciais existentes. Se já houver tabelas, faça backup e confira a compatibilidade do schema antes de adotar o histórico de migrações.

Abra dois terminais na raiz e execute `npm run dev:api` em um e `npm run dev:web` no outro. Acesse o painel em `http://127.0.0.1:5173`. Use esse endereço para corresponder ao `WEB_ORIGIN` do exemplo.

## Hospedagem

Para instalar em uma VPS, siga o [passo a passo para a HostGator](docs/HOSPEDAGEM_HOSTGATOR.md).

## Asaas: testes e boletos reais

Em **Conta de recebimento**, selecione **Asaas** para conectar a chave da API de testes pelo campo protegido. A validação confere o titular da conta, cifra a credencial por empresa e finalidade e permite gerar e consultar boletos de Sandbox vinculados às notas ou às parcelas de um orçamento aprovado. As cobranças de assinatura usam a conexão separada em **Conta das assinaturas**. Configure também o webhook autenticado exibido após a conexão. [Guia de configuração e limites da integração](docs/ASAAS.md).

Em **Conta de recebimento → Alterar conta → Asaas · Produção**, o proprietário conecta a conta normal. A conexão confere titularidade e aprovação cadastral sem criar cobranças. Configure o webhook próprio dessa conexão. A migração preserva todas as credenciais e cobranças anteriores como Sandbox, com criptografia e conexões independentes por ambiente.

Abra uma NFS-e já autorizada em **Notas fiscais → Ver cobrança**, informe o vencimento e salve o planejamento. **Revisar boleto real** mostra cliente, documento, valor, vencimento e chave da nota sem criar o boleto. A geração exige marcar a autorização e clicar em **Autorizar e gerar boleto real**. Mudanças nos dados invalidam a revisão. Rascunhos e testes não geram boletos reais. A produção desta etapa cobre notas autorizadas diretamente; orçamentos e assinaturas permanecem no fluxo anterior.

O cofre utiliza `BILLING_CREDENTIAL_KEY` ou uma chave separada derivada do segredo externo já usado pelo cofre A1. Informe a chave Asaas somente no campo protegido do painel. Não a coloque no repositório, em variáveis de ambiente do Render ou no chat. Retornos de Sandbox não liquidam cobranças reais nem emitem NFS-e.

Se perder o token do webhook, use **Redefinir token do webhook** na conexão do ambiente correto. Copie o novo token antes de salvar e atualize-o também no Asaas. A chave da API e o histórico são preservados, e o token anterior deixa de funcionar. Chaves de API expostas precisam ser revogadas no Asaas e substituídas pelo campo protegido.

## Criar o primeiro acesso

Com o banco local iniciado e as migrações aplicadas, use o comando administrativo a seguir com o CNPJ e os dados da empresa de desenvolvimento. A senha é solicitada no terminal sem eco e deve conter uma letra maiúscula, um número e um caractere especial, sem mínimo fixo de tamanho. O limite técnico é de 128 caracteres. Espaço e letras acentuadas não contam como caractere especial; letras maiúsculas acentuadas são aceitas como maiúsculas. Senhas existentes continuam funcionando.

```sh
npm run auth:provision -- --cnpj 12345678000100 --company "Empresa de desenvolvimento" --email admin@example.test --name "Responsável" --role OWNER
```

Entre no painel com o documento cadastrado, e-mail e senha. O formulário aceita CPF e CNPJ com ou sem máscara. Contas de pessoa física podem ser cadastradas por convite do proprietário da plataforma ou pelo comando administrativo com `--cpf` no lugar de `--cnpj`. Para criar um vínculo em uma organização existente, informe o documento, o e-mail e um papel explícito entre `OWNER`, `ADMIN`, `OPERATOR`, `ACCOUNTANT` e `VIEWER`. Use `--name` quando a identidade for nova. O comando preserva as senhas e os vínculos existentes e exige acesso administrativo ao banco. Em automação, forneça uma única linha de senha pela entrada padrão, por meio do gerenciador de segredos.

Em uma empresa com CNPJ, o proprietário pode ativar **Organização → Acesso com CPF** com a senha atual. O CPF permite entrar nessa empresa com o mesmo e-mail e senha. Quando o CPF e as credenciais correspondem a mais de uma conta, o painel pede a escolha da conta antes de abrir a sessão. O proprietário pode alterar ou desvincular o próprio CPF nessa mesma tela.

Os campos de documento aplicam a máscara de CPF ou CNPJ ao digitar ou colar. As datas completas usam DD/MM/AAAA e o seletor de calendário quando disponível.

Em **Painel → Planilhas**, importe um arquivo Excel `.xlsx` ou CSV UTF-8 de até 5 MB, com os cabeçalhos na primeira linha. Selecione a aba, confira os dados e configure até seis gráficos de contagem, soma ou média por coluna. A leitura e os cálculos acontecem no navegador durante a análise. Valores numéricos em texto seguem o padrão brasileiro.

## Rotas

Os cadastros de organizações incluem regime tributário, apuração do Simples, regime especial de ISS, inscrição estadual, endereço e representante legal. Clientes e fornecedores incluem endereço, inscrições, responsável pelo atendimento e contatos financeiros. Os detalhes das contas a pagar e das contas a receber vinculadas a vendas mostram o contato financeiro correspondente. Todos os campos adicionais são opcionais para preservar os cadastros existentes.

Em **Serviços**, informe o código nacional completo (`cTribNac`, 6 dígitos), o complemento municipal (`cTribMun`, 3 dígitos) e o NBS (9 dígitos). O código `14.01` identifica um subitem e exige a escolha do desdobramento de 6 dígitos correspondente. A preparação da DPS sugere o NBS do serviço, o regime salvo da empresa e o endereço do tomador quando completo. Os modelos fiscais já revisados têm precedência. O CST do IBS/CBS, a classificação tributária e o indicador da operação ficam disponíveis para revisão cadastral. [Leiautes e tabelas oficiais da NFS-e](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual)

Em **Produtos e estoque**, registre descrição, unidade, NCM, CFOP, CST de ICMS, CSOSN, CST do IBS/CBS, `cClassTrib` e alíquotas de IBS estadual, IBS municipal e CBS. A classificação deve começar pelos três dígitos do CST correspondente, e as alíquotas aceitam até quatro casas decimais entre 0 e 100. O fornecedor permanece vinculado à empresa da sessão. Esses parâmetros ampliam a ficha cadastral. A geração dos grupos IBS/CBS no XML e a emissão de NF-e de mercadorias exigem implementação e homologação específicas. [Tabelas de classificação tributária](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=%2FNJarYc9nus%3D)

O cronograma de obrigatoriedade varia por natureza da operação e regime tributário. A referência publicada em 13/11/2026 pelo CGNFS-e descreve prazos escalonados entre janeiro e março de 2027 e preserva hipóteses com vigência anterior. [Comunicado oficial sobre o cronograma](https://www.gov.br/nfse/pt-br/noticias/cgnfs-e-informa-ato-conjunto-rfb-cgibs-no-7-2026-atualiza-o-cronograma-de-obrigatoriedade-de-emissao-da-nfs-e-para-ibs-e-cbs/)

| Rota | Resultado |
| --- | --- |
| `http://127.0.0.1:3333/api/health` | HTTP 200 se o processo da API estiver respondendo |
| `http://127.0.0.1:3333/api/health/ready` | HTTP 200 se o Prisma conseguir consultar o PostgreSQL ou HTTP 503 se o banco estiver indisponível |
| `POST /api/auth/login` | Recebe `email`, `password` e `organizationDocument` (CPF ou CNPJ). Com mais de uma conta por CPF, retorna HTTP 409 com as opções. Reenvie os dados com `account` igual à chave da opção escolhida. O campo legado `organizationCnpj` segue aceito. |
| `GET, PUT /api/auth/cpf-login` | Exibe o CPF mascarado do proprietário da empresa ou atualiza seu vínculo com confirmação da senha. Envie `cpf: null` para desvincular. |
| `GET /api/auth/session` | Retorna o usuário, a empresa e o papel vigentes ou HTTP 401 |
| `POST /api/auth/logout` | Revoga a sessão atual e remove o cookie |
| `GET /api/auth/audit` | Mostra os últimos 50 eventos de autenticação da empresa da sessão para `OWNER` e `ADMIN` |
| `GET, PATCH, DELETE /api/organizations/current` | Consulta, edita ou arquiva a organização da sessão |
| `POST /api/organizations` | Cria uma empresa e vincula o usuário criador como `OWNER` |
| `GET, POST /api/customers` e `GET, PATCH, DELETE /api/customers/:id` | Consulta e mantém os clientes da empresa |
| `GET, POST /api/services` e `GET, PATCH, DELETE /api/services/:id` | Consulta e mantém os serviços da empresa |
| `GET, POST /api/invoices` | Lista e cria rascunhos de NFS-e da empresa da sessão. Na criação, informe `customerId` ou um documento (`customerCpf` ou `customerCnpj`) com `customerName`. |
| `POST /api/invoices/customer-lookup` | Recebe `cpf` ou `cnpj` e procura o cliente na empresa da sessão. Para um CNPJ novo, sugere a razão social pela BrasilAPI. |
| `GET /api/invoices/issued` | Lista as NFS-e emitidas da empresa da sessão, com paginação e indicação de documentos disponíveis |
| `GET /api/dashboard/issuance` | Resume a quantidade, o valor total e a distribuição por dia de NFS-e autorizadas da conta da sessão. Aceita `month=AAAA-MM` e usa o mês atual de Brasília por padrão. |
| `PATCH, DELETE /api/invoices/:id` | Edita ou exclui um rascunho da empresa da sessão |
| `GET, POST /api/invoices/:id/dps` | Consulta e prepara a DPS assinada localmente, com a versão do rascunho no `If-Match` |
| `GET, POST /api/invoices/:id/dps/:dpsId/homologation` | Consulta o resultado salvo ou inicia um envio em produção restrita com `confirmTest: true` |
| `POST /api/invoices/:id/dps/:dpsId/homologation/reconcile` | Recupera a situação de uma tentativa pendente na SEFIN de testes |
| `GET /api/invoices/:id/dps/:dpsId/homologation/xml` | Baixa o XML da NFS-e de teste autorizada |
| `GET /api/invoices/activity` | Mostra o histórico de rascunhos para `OWNER` e `ADMIN` |
| `GET /api/reports/drafts` e `GET /api/reports/drafts.csv` | Filtra, totaliza e exporta rascunhos por período |
| `GET, POST /api/schedules` | Lista ou cria recorrências mensais para preparar rascunhos |
| `POST /api/schedules/monthly` | Configura uma nota mensal por cliente e tipo para o dia 1 |
| `PATCH /api/schedules/:id` | Configura o dia, pausa ou reativa a recorrência |
| `GET, PUT /api/schedules/:id/automatic-production` | Confere e autoriza ou pausa a emissão mensal automática; somente proprietário |
| `GET /api/team` | Lista os membros da empresa para `OWNER` e `ADMIN` |
| `GET, POST /api/team/invitations` | Consulta convites pendentes; o proprietário gera convites individuais com papel e setor |
| `DELETE /api/team/invitations/:id` | Revoga um convite pendente da própria empresa |
| `POST /api/auth/activate-team` | Ativa um convite válido de equipe sem redefinir senhas existentes |
| `PATCH, DELETE /api/team/:id` | Permite ao proprietário alterar o papel ou revogar o acesso de outro membro |
| `GET, PUT, DELETE /api/certificates` | Consulta a situação do A1 da empresa, cadastra, substitui ou remove o certificado |
| `POST /api/certificates/production-lookup` | Consulta uma NFS-e já emitida pelo CNPJ habilitado, com o A1 cadastrado |
| `POST /api/auth/activate` | Resgata o convite de uso único para criar o vínculo de proprietário de uma empresa |
| `GET, POST /api/platform/companies` | Lista ou cadastra empresas assinantes para o proprietário da plataforma |
| `POST /api/platform/companies/:id/invitation` | Renova um convite pendente |
| `PATCH /api/platform/companies/:id/access` | Suspende ou reativa o acesso da empresa assinante |
| `GET, PUT /api/receiving-account` | Consulta o resumo ou configura a conta de recebimento da empresa |
| `GET, POST /api/boletos` e `PATCH /api/boletos/:id` | Acompanha boletos externos vinculados às notas e aos orçamentos da empresa |
| `POST /api/boletos/quote/:quoteId` | Planeja boleto à vista ou parcelas mensais de um orçamento aprovado |
| `GET, PUT /api/platform/receiving-account` | Configura a conta que recebe as assinaturas do Fiscal Floow |
| `GET, POST /api/platform/companies/:id/boletos` e `PATCH /api/platform/companies/:id/boletos/:boletoId` | Acompanha boletos de assinatura de uma empresa |

O Redis está provisionado para a futura fila. O readiness da API verifica a conectividade com o PostgreSQL. Para parar os serviços e preservar os dados, use `docker compose --env-file apps/api/.env down`.

## Navegação do painel

Na **Visão geral**, use os atalhos para abrir clientes e rascunhos ou iniciar uma nota avulsa, de acordo com as permissões do seu perfil. O menu agrupa as páginas em **Painel**, **Fiscal**, **Cadastros** e **Empresa**. No celular, abra **Menu** para navegar. As listas de clientes, serviços, rascunhos e notas por cliente exibem os registros em cartões nas telas menores.

O painel **Emissões do mês** mostra a quantidade, o valor total e o gráfico diário das NFS-e autorizadas registradas na conta. A seleção começa no mês atual e permite consultar os 11 meses anteriores. Os totais usam a data de autorização no horário de Brasília. Rascunhos, notas canceladas e documentos disponíveis apenas em portais externos ficam fora dos números.

Na página **Recorrências**, os cartões mostram cliente, tipo, valor, frequência, próxima execução e situação. O resumo considera todas as programações da empresa, inclusive pausadas; o valor é o total programado, não o total de notas emitidas. A busca por cliente, os filtros de situação e tipo e a ordenação são aplicados no servidor antes da paginação. Abrir a página ou usar os filtros não ativa programações nem emite notas.

Em **Clientes** e nos seletores de cliente das notas, orçamentos e demais formulários, a ordem inicial é **Nome: A–Z**. Use **Ordenar clientes** para escolher Z–A, mais recentes ou mais antigos, mantendo a pesquisa pelo nome. A ordenação por cadastro usa a data de criação com desempate pelo identificador e considera todo o cadastro da empresa antes de paginar. A API de clientes aceita `sort=name_asc|name_desc|newest|oldest` junto de `q`, `page` e `limit`.

As páginas de Clientes, Boletos, Contas e comissões, Rascunhos, Notas fiscais, Vendas, Ordens de serviço, Planilhas e Relatórios compartilham cabeçalhos por área, campos padronizados, listas com ações organizadas e adaptação para celular. A apresentação não altera as confirmações de emissão, de cobrança ou de arquivamento.

As listas também usam identificação visual de clientes, estados vazios explicativos e status com texto e cor. Vendas, orçamentos e ordens exibem cartões com referência, cliente, datas e valor; Contas destaca o saldo e o vencimento. Os contadores das listas indicam explicitamente a página carregada. Planilhas apresenta as três etapas da importação e Relatórios diferencia valores de rascunhos de emissões autorizadas.

Em **Notas fiscais**, o acesso à nota avulsa e à configuração mensal fica separado do histórico. Cada nota reúne descrição expansível, situação, PDF, XML, chave de acesso e consulta ao Portal Nacional conforme a disponibilidade dos documentos. O XML também pode ser baixado diretamente dessa lista, pela mesma rota autenticada do histórico do cliente. Abrir as telas e baixar documentos são operações de consulta; não autorizam emissão de nota ou de boleto.

Para notas mensais separadas no mesmo CPF ou CNPJ, preencha **Contrato ou unidade** ao configurar a mensalidade. Cada nome mantém seu próprio valor e programação. O mesmo cliente pode ter, por exemplo, três unidades CEI, cada uma com uma mensalidade. Repetir o mesmo cliente, contrato e tipo reutiliza a configuração; alterações incompatíveis exigem edição em Recorrências. O campo também aparece na configuração e na busca das recorrências. Sem contrato informado, o fluxo de uma mensalidade por cliente e tipo continua funcionando.

## Cadastros e permissões

Em **Clientes → Novo cliente / Editar → Responsável pelo cliente**, informe nome, WhatsApp com DDD, telefone alternativo e e-mail do responsável. Os campos são opcionais e independentes do contato financeiro. O WhatsApp abre a conversa no número cadastrado; o telefone alternativo abre o discador nos dispositivos compatíveis.

O WhatsApp e o telefone alternativo recebem máscara ao digitar ou colar: `(11) 99999-0000` para celular e `(11) 3333-0000` para fixo. O código do país usado nos links é preservado. Na própria tela de envio também é possível cadastrar só WhatsApp, só e-mail ou ambos.

Na lista de clientes, **Enviar documentos** consulta somente os documentos daquele cliente na empresa da sessão. Escolha **Notas fiscais**, **Orçamentos**, **Ordens de serviço** ou **Boletos** (conforme o papel). Prepare o PDF e use **Compartilhar PDF** quando o navegador oferecer envio de arquivos; escolha o aplicativo e o destinatário. Para usar o destinatário cadastrado, baixe o arquivo, abra **WhatsApp** ou **E-mail do responsável** e anexe o PDF no aplicativo. Os links abrem uma mensagem para revisão, sem enviar automaticamente e sem anexos automáticos por `mailto` ou `wa.me`. Boletos Asaas já existentes podem incluir o próprio link na mensagem. Planejamentos sem link não podem ser enviados como boletos emitidos. Nenhum documento fiscal ou cobrança é criado ao consultar ou compartilhar. Não são criados links públicos para PDFs privados do painel.

Em **Notas fiscais**, o botão **Enviar ao cliente** da nota abre essa mesma área com o cliente e a nota selecionados. Os detalhes de **Orçamentos** e **Ordens de serviço** também têm o atalho **Enviar ao responsável**. O PDF da ordem de serviço usa a identidade visual da empresa e o título e prazo próprios da ordem. A consulta de documentos permite filtrar por documento sem alterar seu estado.

O cálculo dos alertas de validade pode ser verificado com `npm run test --workspace @fiscalflow/web`, incluindo os limites de 30 dias, 7 dias e o instante do vencimento.

Em **Organização**, o perfil reúne identificação, enquadramento tributário, endereço e representante legal em cartões. As abas **Logo e identidade visual** e **Acesso e configurações** organizam a marca, os contatos comerciais e as ações do responsável. A edição cadastral continua disponível ao proprietário e ao administrador; o arquivamento permanece exclusivo do proprietário.

Em **Certificados**, a validade do A1 aparece com a data e a contagem de dias. O sistema exibe um aviso a partir de 30 dias antes do vencimento e um alerta mais forte nos últimos 7 dias ou após vencer, tanto nessa página quanto no painel e nas demais páginas do responsável. A contagem se atualiza enquanto o site está aberto; os metadados são consultados ao voltar à aba e periodicamente. A renovação e a remoção atualizam a situação exibida. Esses avisos são internos ao Fiscal Floow.

Em **Recorrências → Configurar**, a opção **Atualizar o mês anterior na descrição da manutenção** substitui o nome do mês ao preparar cada nota. Em dezembro, o texto menciona NOVEMBRO; em janeiro, DEZEMBRO. A competência mantém o mês da emissão. A prévia da descrição aparece em **Ver descrição e histórico** e na revisão da emissão automática. As notas já preparadas mantêm o texto registrado. Alterar a descrição ou sua regra revoga uma autorização automática anterior e exige nova conferência.


Após entrar, abra **Organização**, **Clientes** ou **Serviços** no painel. Use **Nova organização** para cadastrar outra empresa. Para administrá-la, saia e entre com o novo CNPJ e suas credenciais atuais. O cadastro da empresa permite alterar razão social, nome fantasia, inscrição municipal e código IBGE. O CNPJ identifica a empresa desde sua criação.

| Operação | Papéis |
| --- | --- |
| Consultar os cadastros da empresa | Todos os membros |
| Criar ou arquivar uma organização | `OWNER` |
| Editar a organização da sessão | `OWNER`, `ADMIN` |
| Criar e editar clientes e serviços | `OWNER`, `ADMIN`, `OPERATOR` |
| Arquivar clientes e serviços | `OWNER`, `ADMIN` |

Os cadastros arquivados saem das listagens e preservam o histórico. O arquivamento de uma organização encerra suas sessões e bloqueia novos logins nela. O CNPJ da empresa e o documento do cliente continuam reservados após o arquivamento.

As listas de clientes e serviços aceitam `page` e `limit` e retornam `items` e `hasNext`. Envie valores monetários como texto decimal. A API valida o formato cadastral e aceita CNPJ numérico ou alfanumérico. Os códigos fiscais informados são campos cadastrais. [Receita Federal](https://normas.receita.fazenda.gov.br/sijut2consulta/anexoOutros.action?idArquivoBinario=76204) · [Códigos de municípios do IBGE](https://www.ibge.gov.br/explica/codigos-dos-municipios.php)

Em **Rascunhos**, selecione um cliente, informe a descrição e o valor e salve. Um serviço ativo pode preencher a descrição e o valor padrão. Todos os papéis podem consultar. `OWNER`, `ADMIN` e `OPERATOR` podem criar e editar, e `OWNER` e `ADMIN` podem excluir e abrir **Ver histórico**. A exclusão tira o rascunho da lista e preserva o histórico. O `POST /api/invoices` requer um UUID no cabeçalho `Idempotency-Key`. As alterações exigem o `updatedAt` entre aspas no cabeçalho `If-Match` para evitar sobrescrever uma versão mais recente.

Em **Equipe**, o proprietário usa **Convidar funcionário ou setor** para informar nome, e-mail, setor opcional e nível de acesso (Administrador, Operador, Contador ou Visualizador). Copie o link gerado e compartilhe com a pessoa responsável: não há envio automático de e-mail. O convite vale por sete dias, só pode ser utilizado uma vez e pode ser revogado antes da ativação. Uma conta nova define uma senha com pelo menos uma letra maiúscula, um número e um caractere especial; quem já usa o Fiscal Floow confirma sua senha atual, que é preservada. Para entrar, o funcionário usa o CPF/CNPJ da empresa, o e-mail do convite e sua própria senha. Diferentes funcionários e dispositivos podem trabalhar simultaneamente, respeitando as permissões de cada papel.

Proprietários e administradores consultam os membros e os convites pendentes da empresa. O proprietário pode alterar o papel e o setor ou revogar o acesso de outros membros. Alterar apenas o setor preserva as sessões; mudar o papel ou revogar o vínculo encerra as sessões do membro somente nessa empresa. O comando administrativo de provisionamento continua disponível para manutenção.

Em **Relatórios**, proprietários, administradores e contadores podem consultar e exportar os rascunhos ativos da empresa. O período usa a data de criação no horário de Brasília e inclui até 366 dias. A exportação CSV aceita até 5.000 registros por período. Os totais representam os valores dos rascunhos.

Em **Rascunhos**, proprietários e administradores podem escolher **Criar recorrência** para usar um rascunho como modelo. A recorrência copia o cliente, o serviço, a descrição e o valor no momento da criação. Em **Recorrências**, é possível alterar o dia, pausar ou reativar. A API verifica os horários a cada minuto enquanto está em execução. O horário programado é 8h de Brasília. Se o dia escolhido ultrapassar o fim do mês, usa o último dia. Se a API estiver desligada na data programada, prepara um único rascunho pendente na retomada. O cliente ou serviço indisponível pausa a recorrência e o motivo aparece no painel. Os registros gerados entram na lista de rascunhos para revisão.

Em **Notas fiscais**, use **Nova nota avulsa** para preparar um rascunho sem recorrência. Em **Configurar nota mensal**, escolha o cliente, o serviço, o valor e o tipo **Mensalidade**, **Modernização** ou **Orçamento**. Também é possível abrir essa configuração a partir da lista de clientes. O rascunho mensal é preparado no dia 1 às 8h de Brasília, e a categoria acompanha o rascunho. Há uma configuração mensal por cliente e tipo. Em **Recorrências**, ajuste o tipo, o serviço, a descrição e o valor, ou pause o agendamento. As categorias são internas ao painel. O código tributário vem dos dados do serviço.

Por padrão, recorrências continuam preparando rascunhos. Para emissão real automática, o proprietário abre **Emissão automática**, confere o cliente, valor, descrição e parâmetros fiscais e confirma a autorização recorrente. A empresa precisa estar liberada no painel da plataforma, com serviço ativo, parâmetros fiscais salvos e A1 válido inclusive na próxima execução. O primeiro envio fica agendado para o próximo dia 1 às 8h de Brasília; a competência é o mês da emissão. Ativar não envia nenhuma nota imediatamente. Alterações relevantes invalidam a autorização e exigem nova conferência. O histórico da recorrência mostra autorizações, pendências e bloqueios. Respostas incertas são consultadas sem novo envio. Essa função não cria boletos. [Condições e recuperação](docs/PRODUCAO_NFSE.md#emissão-mensal-automática).

## Notas e PDFs

Em **Fiscal → Notas fiscais → Nova nota avulsa**, digite o CNPJ do cliente ou clique em **Buscar pelo CPF**. O painel usa o cadastro da própria empresa, se já existir. Para um CPF novo, digite o nome completo. Para um CNPJ novo, confira a razão social sugerida pela BrasilAPI ou preencha o campo manualmente quando a consulta ficar indisponível. **Buscar pelo nome** permite selecionar um cliente cadastrado. [Consulta de CNPJ da BrasilAPI](https://brasilapi.com.br/docs#tag/CNPJ)

Preencha a descrição, o valor e a competência. Ao clicar em **Continuar para revisão**, o sistema salva o cliente novo junto com o rascunho. **Revisar nota → Emitir NFS-e** mantém o fluxo em Notas fiscais. O painel reutiliza os dados fiscais revisados para o cliente e o serviço, com opção de adotar um padrão do serviço para outros clientes sem retenção. A assinatura e a transmissão seguem as permissões do ambiente.

Em **Fiscal → Notas fiscais → Notas emitidas**, consulte as NFS-e da empresa e use **Baixar PDF da NFS-e** na linha desejada. O arquivo é baixado sem abrir o cadastro do cliente.

Em **Clientes**, escolha **Ver notas** na linha do cliente ou abra o cadastro e clique em **Ver notas do cliente**. A página reúne os registros daquele cliente com data, descrição, valor e situação. Quando houver uma DPS assinada para a versão atual do rascunho, **Baixar PDF de teste** salva uma prévia A4 com a estrutura visual do DANFSe v2.0. A marcação **SEM VALOR FISCAL** aparece em todas as páginas. Os valores apurados só aparecem no DANFSe da nota autorizada.

Para uma NFS-e com XML autorizado no histórico, **Baixar PDF da NFS-e** baixa o DANFSe gerado pelo Fiscal Floow a partir desse XML. **Baixar XML da NFS-e** baixa o arquivo fiscal original. Use **Consultar no Portal Nacional** para conferir a autenticidade ou baixar a via gerada pelo portal. [Consulta oficial de NFS-e e DANFSe](https://www.gov.br/pt-br/servicos/consultar-nota-fiscal-de-servico-eletronica)

## Gestão comercial

Em **Comercial → Orçamentos → Novo orçamento**, monte a proposta e acompanhe a prévia enquanto edita o cliente, os itens, os valores e as observações. Em **Importar do Word**, abra um arquivo `.docx` de até 5 MB e revise o texto antes de acrescentá-lo às observações ou substituir o texto atual. O campo aceita até 2.000 caracteres. A importação aproveita texto e quebras de linha. Cadastre produtos e serviços na lista de itens.

Depois de salvar o orçamento, abra os detalhes e clique em **Baixar Word** para editar a proposta no Microsoft Word. O arquivo `.docx` inclui dados da empresa e do cliente, itens, valores, observações, logo e marca d’água quando configurados. O download é uma cópia do orçamento. Para atualizar a proposta no Fiscal Floow e no Orçamento Express, edite e salve a versão do painel.

Em **Empresa → Organização → Identidade visual e dados comerciais**, o proprietário ou administrador pode salvar endereço, e-mail, telefone, logo e uma imagem própria de marca d’água. O logo aparece no cabeçalho. Com **Exibir marca d’água no orçamento** marcado, o fundo usa a imagem própria ou o logo caso o campo esteja vazio. Abra a proposta e clique em **Baixar PDF** para obter o documento A4 com a identidade visual da organização.

Em **Comercial → Orçamentos**, salve a proposta com o cliente cadastrado e clique em **Gerar link para o cliente** no cartão **Orçamento Express**. O cliente abre o link com o CPF ou CNPJ do próprio cadastro e registra a aprovação ou recusa. O painel exibe a resposta e a data. O link permite responder por até 30 dias, respeitando a validade da proposta. Uma edição da proposta desativa o link anterior. Depois de uma resposta, crie outro orçamento para oferecer condições diferentes.

Após a aprovação, abra **Faturar orçamento aprovado**. **Preparar NFS-e** leva direto à preparação da nota com o cliente e o total dos itens de serviço. Informe a competência e confira a DPS antes do envio. O atalho fiscal exige itens de um único serviço cadastrado. **Abrir cobrança do orçamento** usa o total da proposta. Escolha **À vista** ou até 24 parcelas mensais e informe o primeiro vencimento. O sistema preserva o total em centavos e vincula a cobrança ao orçamento para consulta a partir da nota. Registre os títulos reais no banco e informe as referências em **Boletos**.

Em **Cadastros → Produtos e estoque**, cadastre o SKU, preço, custo, estoque mínimo e, se quiser, o fornecedor. Use **Estoque** para registrar entradas e saídas e consultar o histórico. O produto começa com saldo zero. Somente proprietários e administradores podem movimentar estoque manualmente ou arquivar produtos.

Em **Comercial**, crie orçamentos e ordens de serviço com itens de produtos e serviços. O orçamento pode virar uma venda. Conclua a ordem de serviço antes de convertê-la. Na tela de detalhes, use **Imprimir / salvar PDF** para exportar o documento comercial.

Na venda, informe o vencimento, a quantidade de parcelas mensais e, se houver, o responsável e o percentual de comissão. A confirmação atualiza o estoque e gera as contas a receber. A comissão vira uma conta a pagar separada. A venda com cliente e itens de um único serviço pode criar um rascunho de NFS-e com o valor desses itens. O rascunho aparece em **Fiscal → Rascunhos**. Revise os dados fiscais antes de preparar a DPS.

Em **Financeiro → Contas e comissões**, proprietários, administradores e contadores podem lançar contas, registrar baixas integrais ou parciais e salvar o comprovante comercial de cada baixa. Proprietários e administradores podem estornar baixas e cancelar contas manuais sem baixas ativas. Para cancelar uma venda confirmada, estorne as baixas vinculadas e revise o rascunho fiscal. O cancelamento repõe o estoque e cancela as contas da venda.

O **Painel gerencial** separa vendas confirmadas de entradas e saídas registradas. A margem exibida usa o custo dos produtos no momento do cadastro da venda. O saldo de caixa considera apenas as baixas do período e o CSV mostra as movimentações diárias. Boletos e notas fiscais continuam com seus fluxos próprios. O módulo comercial gera documentos de gestão e rascunhos de NFS-e.

Depois de atualizar o código, execute `npm run db:generate` e `npm run db:deploy` antes de reiniciar a API.

## Empresas assinantes e boletos

Para habilitar o painel da plataforma, use o provisionamento administrativo com `--platform-owner`, informando o CNPJ e o e-mail de um vínculo `OWNER` já existente. A atribuição vale para aquele vínculo e preserva a senha.

```sh
npm run auth:provision -- --cnpj 12345678000100 --email admin@example.test --role OWNER --platform-owner
```

Em uma instalação hospedada, o administrador pode criar o primeiro proprietário da plataforma com `FISCALFLOW_FIRST_ACCESS`, incluindo `platformOwner: true` no JSON de inicialização. Informe `cnpj`, `company`, `email`, `name`, `tokenHash` (SHA-256 de um código aleatório de 32 bytes em base64url) e `expiresAt` em UTC, com até 48 horas de validade. Use o código no fragmento do link de ativação. O servidor só cria o convite privilegiado se a conta ainda não existir e se não houver outro proprietário ou convite da plataforma. Após a criação, remova a configuração de inicialização. Convites de assinantes gerados no painel criam proprietários de suas próprias empresas.

Em **Plataforma → Empresas assinantes**, cadastre a empresa e copie o link de primeiro acesso para enviar ao responsável. O link vence em 48 horas e permite uma ativação. Quem já tem uma identidade no Fiscal Floow usa sua senha existente. Suspender uma empresa encerra as sessões dela. Depois da reativação, a equipe entra novamente com as próprias credenciais.

Para convidar uma pessoa física, use o CPF no campo **CPF ou CNPJ**. O titular ativa o convite e entra com o CPF cadastrado, o e-mail e a senha. O CPF aparece mascarado nos cadastros. O fluxo de assinatura de DPS com e-CNPJ A1 é destinado às contas cadastradas com CNPJ.

Em **Financeiro → Conta de recebimento**, o proprietário escolhe **Celcoin** ou **Meu banco** e cadastra a conta da empresa. Em **Meu banco**, pesquise por nome ou código no catálogo de instituições do Banco Central, abra **Ver todas as instituições** ou use o cadastro manual. A tela mostra um resumo mascarado. Use **Ver cobrança** em **Rascunhos** ou no histórico de notas do cliente para acompanhar um boleto. Em **Financeiro → Boletos**, filtre a lista e registre a referência do título depois da emissão no banco. **Atrasado** indica que o boleto registrado passou do vencimento no horário de Brasília. **Dar baixa** registra uma confirmação manual após a conferência do crédito no extrato.

Em **Meu banco**, a lista abre com os participantes do STR que têm código de três dígitos. Pesquise pelo nome ou código e selecione a instituição para preencher esses campos. **Informar outro banco** permite preenchimento manual. O catálogo incluído em `apps/web/src/billing/bank-directory.json` deriva da [Lista de Participantes do STR](https://dadosabertos.bcb.gov.br/dataset/lista-de-participantes-do-str) do Banco Central, baixada em 16/11/2026, sob a [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

As assinaturas usam a conta configurada separadamente em **Plataforma → Conta das assinaturas**. Em **Empresas assinantes → Cobranças**, planeje uma cobrança por competência para a empresa selecionada. O acompanhamento é independente das cobranças que ela faz para os próprios clientes.

O painel acompanha boletos emitidos no banco ou na Celcoin. A emissão e a conciliação em produção dependem da homologação com a instituição de cada empresa. [Registro do boleto no Banco Central](https://www.bcb.gov.br/meubc/faqs/s/boleto)

### Celcoin BaaS em Sandbox

O conector usa a API de Bolepix do produto **cel_banking/BaaS** no Sandbox. Solicite à Celcoin as credenciais desse produto, a conta recebedora e a chave Pix de teste e os dados do pagador de teste. [Credenciais da Celcoin](https://developers.celcoin.com.br/docs/obtendo-acesso-%C3%A0s-apis) · [Emissão de boleto no BaaS](https://developers.celcoin.com.br/docs/criar-uma-cobran%C3%A7a-avulsa)

Em desenvolvimento, aponte `CELCOIN_SANDBOX_CONFIG_FILE` para um arquivo JSON protegido, fora do repositório e legível só pelo serviço. O arquivo contém uma lista de conexões. Cada conexão tem os campos abaixo.

| Campo | Preenchimento |
| --- | --- |
| `organizationCnpj` | CNPJ da organização no Fiscal Floow sem pontuação. Para assinaturas, use o CNPJ da organização em que o proprietário da plataforma entra. |
| `purpose` | `SERVICE` para cobranças da própria empresa ou `SUBSCRIPTION` para assinaturas do Fiscal Floow. |
| `clientId`, `clientSecret` | Credenciais OAuth2 do produto BaaS no Sandbox. |
| `receiver` | Objeto com `account` e `document` da conta recebedora fornecida para testes. |
| `pixKey` | Chave Pix da conta Sandbox, fornecida ou cadastrada para testes. |
| `debtor` | Objeto com `name`, `document`, `city`, `publicArea`, `number`, `neighborhood`, `postalCode` e `state` do pagador fictício. Use documentos e CEP sem pontuação. |

Depois de reiniciar a API, escolha **Celcoin** em **Conta de recebimento** ou **Conta das assinaturas**. Planeje uma cobrança e clique em **Gerar boleto de teste**. A Celcoin recebe um valor fixo de R$ 10,00 e os dados do pagador de teste configurado. Use **Consultar teste Celcoin** para consultar a mesma tentativa, inclusive quando aparecer **Aguardando consulta**. Os dados do cliente e o valor da nota ficam no Fiscal Floow. O teste tem situação própria e o crédito confirmado no Sandbox fica separado da baixa manual do boleto acompanhado. [Consultar boleto emitido](https://developers.celcoin.com.br/docs/consultar-cobranca-avulsa)

## Certificado A1 e preparação da DPS

O painel avisa proprietários e administradores quando faltam até 30 dias para o vencimento do A1 e enquanto o certificado estiver vencido. O aviso abre a aba **Certificados**.

Para habilitar o cofre, injete `FISCAL_CERTIFICATE_KEY` com uma chave aleatória de 32 bytes em base64url, guardada fora do banco e do repositório. Configure `FISCAL_CERTIFICATE_ROOTS_FILE` com o caminho de um PEM que contenha somente as raízes ICP-Brasil confiáveis usadas pela sua instalação. Preserve a chave entre reinicializações. Uma troca de chave sem migração exige cadastrar novamente o A1. [Raízes oficiais do ITI](https://www.gov.br/iti/pt-br/assuntos/repositorio/repositorio-ac-raiz)

No Render, coloque os PEM públicos em **Environment → Secret Files** e use os caminhos `/etc/secrets/<nome-do-arquivo>` nas variáveis do cofre. Salve a chave e o caminho das raízes na mesma alteração. O serviço web público do Blueprint usa `TRUST_RENDER_PROXY=true` para reconhecer o HTTPS do proxy do Render. Use essa opção quando todas as requisições chegarem pelo proxy da plataforma. Em outras hospedagens, configure os endereços de proxy em `TRUSTED_PROXY_IPS`. [HTTPS no Render](https://render.com/articles/how-to-implement-authentication-and-authorization)

Em **Certificados**, o proprietário cadastra, substitui ou remove o e-CNPJ A1 da empresa. O administrador pode consultar a situação e o vencimento. Exporte o arquivo `.pfx` ou `.p12` protegido por senha. A API usa os intermediários incluídos no arquivo e pode completar a cadeia com um PEM de intermediários públicos configurado em `FISCAL_CERTIFICATE_INTERMEDIATES_FILE`. A validação exige que a cadeia chegue a uma das raízes configuradas. Ela também verifica CNPJ, política A1, validade, finalidade, integridade e correspondência da chave privada. Use HTTPS em produção. A API aceita HTTP somente para o fluxo de desenvolvimento em loopback. A verificação de revogação e o credenciamento devem ser confirmados na homologação. [Atribuição de OIDs da ICP-Brasil](https://www.gov.br/iti/pt-br/assuntos/legislacao/documentos-principais/copy_of_IN152020DOC04.01comanexo.pdf)

Em **Rascunhos**, use **Preparar DPS** para preencher os dados fiscais do cenário de teste, incluindo competência, série e um número ainda disponível. O painel usa os dados do prestador, do cliente e do rascunho, valida o leiaute e assina com o A1 cadastrado. O resultado **DPS assinada localmente** mostra o identificador da declaração. Ela fica armazenada na empresa da sessão. Com `NFSE_HOMOLOGATION_ENABLED=true` e o cofre configurado, o proprietário da empresa pode confirmar **Enviar DPS de teste**. A tela mostra o resultado e permite **Consultar teste na SEFIN** quando a tentativa está pendente. Se a SEFIN autorizar a NFS-e de teste, baixe o XML na mesma tela. O teste fica vinculado à DPS, e a nota continua como rascunho para fins fiscais. [Documentação oficial de produção restrita](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/producao-restrita)

Em **Empresa → Certificados**, o proprietário do CNPJ definido em `NFSE_PRODUCTION_LOOKUP_CNPJ` pode consultar uma nota de produção já emitida pela própria empresa. O painel pede a chave de acesso e devolve número, situação no XML e data de geração. Essa consulta usa exclusivamente `GET /nfse/{chaveAcesso}` na SEFIN de produção. O Fiscal Floow audita o uso do A1. [Manual oficial da API](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-emissor-publico-api-sistema-nacional-nfs-e-v1-2-out2025.pdf)

Em **Plataforma → Empresas assinantes**, o proprietário da plataforma pode usar **Liberar emissão** para uma empresa ativa com e-CNPJ A1 válido cadastrado. Ao liberar, confirme o credenciamento da empresa para emitir via API. A partir daí, o responsável da empresa pode preparar e confirmar cada nota em **Fiscal → Notas fiscais → Nova nota avulsa**. Use **Bloquear emissão** para suspender novos envios e manter a consulta dos pendentes. O roteiro completo está em [Emissão em produção](docs/PRODUCAO_NFSE.md).

Ao assinar uma DPS de produção, o proprietário pode guardar os dados fiscais para o mesmo cliente e serviço. As próximas DPS preenchem os campos guardados e sugerem a numeração da série. Valor, descrição e competência são informados em cada nota.

## Verificar e compilar

Para instalar o painel como aplicativo, abra o Fiscal Floow no Chrome no computador. No menu de três pontos, escolha **Transmitir, salvar e compartilhar → Instalar página como app**. O aplicativo em janela própria usa a mesma conta e precisa de internet. [Ajuda do Google Chrome](https://support.google.com/chrome/answer/9658361?hl=pt-br)

```sh
npm run db:validate
npm test
npm run test:db
npm run typecheck
npm run build
npm audit
```

`npm test` cobre saúde, credenciais, validação fiscal e o contrato da SEFIN com respostas sintéticas. `npm run test:db` requer um PostgreSQL descartável com as migrações aplicadas. Ele cobre login, papéis, auditoria, isolamento entre empresas, recorrências e a preparação local com certificados de teste. Os registros de teste são revertidos ou removidos ao final. Para executar a API compilada, use `npm start --workspace @fiscalflow/api`. O build do painel fica em `apps/web/dist`.

Use `npm run db:migrate -- --name nome_da_migracao` ao desenvolver uma alteração no schema. Use `npm run db:deploy` para aplicar migrações já registradas. O Vite encaminha `/api` para a porta local 3333 em desenvolvimento e na prévia.

Ao atualizar um banco com cadastros anteriores, verifique duplicidades de CNPJ entre organizações e de CPF/CNPJ de clientes dentro de cada empresa, desconsiderando máscara e caixa. A migração `2_registrations` preserva os documentos armazenados e exige unicidade do valor normalizado.

Em produção, sirva o painel e encaminhe `/api` na mesma origem HTTPS. Use `NODE_ENV=production`, defina `WEB_ORIGIN` com a origem exata do painel, injete `DATABASE_URL` por um gerenciador de segredos e aplique as migrações em uma etapa separada. Preencha `TRUSTED_PROXY_IPS` apenas com os IPs dos proxies de entrada que sobrescrevem cabeçalhos encaminhados vindos do cliente. Em múltiplas réplicas, aplique também limites de requisições no ingress, pois os limites da API são por instância. O Compose deste projeto usa credenciais e portas de desenvolvimento.

`WEB_ALTERNATE_ORIGIN` pode indicar a origem HTTPS exata de um segundo endereço que serve a mesma aplicação. No Render, ela permite abrir convites pelo endereço `onrender.com` enquanto alguns provedores de internet ainda resolvem o domínio principal para a hospedagem anterior. Cada endereço mantém seu próprio cookie de sessão.

## Arquitetura e sequência

- `apps/web` contém o painel React, Vite e TypeScript.
- `apps/api` contém Express, TypeScript, Prisma e migrações.
- `docs/ARCHITECTURE.md` registra as decisões e os limites da base atual.
- `AGENTS.md` e `CODEX_PROMPT.md` descrevem as regras de trabalho e a sequência das missões.

## NFS-e Nacional em homologação

O comando `npm run nfse:homologacao -- --help` lista as operações de geração, assinatura e validação local da DPS, além de consulta e envio em produção restrita. Consulte [HOMOLOGACAO_NFSE.md](docs/HOMOLOGACAO_NFSE.md) para preencher o modelo, assinar com seu e-CNPJ A1 e seguir o roteiro de homologação.
