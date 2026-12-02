# Assistente de IA e notas organizadas por mês

## Assistente

O menu **Assistente de IA** recebe um pedido em português por texto ou pelo reconhecimento de voz do navegador. O microfone só preenche o texto: não envia pedidos, não inicia uma gravação contínua e é interrompido ao sair da tela. A disponibilidade depende do navegador, HTTPS e permissão do usuário; quando não há suporte, continua possível digitar.

A integração usa a API Responses da OpenAI com esquema JSON fechado e validação Zod. O modelo recebe somente o pedido digitado/ditado e instruções do sistema, com data de referência em Brasília. O catálogo, documentos fiscais, A1 e credenciais não são anexados ao contexto. A chave da API fica exclusivamente no servidor, cifrada com AES-256-GCM, chave derivada por HKDF e autenticação de organização/versão. `store=false`, prazo de 25 segundos, entrada de até 1.800 caracteres, saída limitada e resposta HTTP de até 64 KiB. Não há ferramentas de execução, URLs fornecidas pelo modelo, SQL, código ou chamadas fiscais na interpretação.

### O que está implementado

- Preparar NFS-e de serviço: extrair cliente, descrição, valor e data; conferir cliente/serviço da própria empresa; após confirmação humana, criar um rascunho e abrir a revisão normal da DPS. **Não assina nem transmite a nota na assistente.**
- Preparar orçamento ou ordem de serviço: selecionar o cliente e um serviço do catálogo, conferir descrição, valor e prazo e criar um documento interno `OPEN` após confirmação. Não confirma venda, altera estoque, publica orçamento express ou envia mensagens.
- Cadastrar cliente: conferir nome e CPF/CNPJ e confirmar pelo endpoint cadastral existente. Não atualiza silenciosamente cadastros existentes.
- Abrir áreas permitidas, incluindo histórico de notas com mês solicitado, boletos, produtos, relatórios e clientes. Uma nota de produto abre o fluxo manual de NF-e; a assistente não escolhe NCM/CFOP/tributação. Gerar boleto, pagar, transmitir/cancelar nota, conceder acesso ou excluir dados continuam nos fluxos manuais próprios.

Os comandos não concedem novas permissões: criação de rascunho/orçamento/OS requer OWNER/ADMIN/OPERATOR; cadastro de cliente requer OWNER/ADMIN. As páginas seguem o papel do usuário. Nomes semelhantes exigem seleção; dados ausentes não são inventados. A conferência permite editar os dados antes de continuar. Competência não informada exige preenchimento explícito.

O servidor grava `AssistantProposal` por organização, autor e chave idempotente. Guarda hash do pedido e intenção validada, não o texto bruto; as propostas expiram em 24 horas. Ler uma proposta exige o mesmo tenant e autor. Não há endpoint de execução financeira na assistente. A confirmação usa as rotas existentes, com seus controles de papel, referências e auditoria. Notas/orçamentos/OS usam a chave estável da proposta para não duplicar registros se a resposta se perder. Interpretar um pedido nunca cria nota, DPS, cobrança, venda ou movimentação de estoque.

### Configuração da API

Somente uma associação OWNER com `platformOwner=true` pode configurar **Assistente de IA → Configurar IA da plataforma**. O campo recebe uma chave `sk-…` e um modelo compatível com respostas estruturadas (padrão `gpt-4.1-mini`). O formulário valida a chave por consulta do modelo, sem gerar texto ou cobranças fiscais, cifra a chave e limpa o campo após salvar. O operador confirma o compartilhamento da conexão com as empresas assinantes e a cobrança de uso na conta de API. A chave nunca é devolvida pela API nem guardada no armazenamento local do navegador. A proprietária pode desconectar para impedir novos pedidos.

`AssistantConnection` é uma configuração SaaS compartilhada, pertencente à organização proprietária, com um único `platformScope=PLATFORM`. Somente uma organização ativa que ainda tenha proprietária da plataforma pode fornecer essa conexão. A versão, o vínculo e uma trava transacional protegem troca/revogação simultâneas. Empresas assinantes veem apenas disponibilidade/modelo e não recebem chave ou versão da conexão. Não existe conexão inicial por padrão.

Alternativamente, o operador do servidor pode fornecer `ASSISTANT_OPENAI_API_KEY` (ou `OPENAI_API_KEY`) e `ASSISTANT_OPENAI_MODEL`. Conexão via ambiente tem prioridade e é gerenciada no Render, não no formulário. A cifra usa `ASSISTANT_CREDENTIAL_KEY` de 32 bytes em base64url ou deriva uma chave separada de `FISCAL_CERTIFICATE_KEY`; nunca substituir o segredo existente do cofre de A1 para ativar a IA.

Limites: 30 solicitações por empresa a cada 15 minutos e 100 preparações nas últimas 24 horas. A quota é serializada por empresa antes da chamada ao provedor. Solicitações concorrentes com a mesma chave não repetem a chamada. Falhas, recusas, saídas incompletas, comandos desconhecidos e indisponibilidade geram erros sanitizados; não há execução por aproximação. Padrões evidentes de senhas/chaves são recusados antes da chamada externa. O usuário é orientado a não incluir segredos no pedido.

**Estado da publicação:** o usuário informou que ainda não possui chave de API. O sistema permanece com conexão de IA pendente, sem chamadas pagas reais. Testes locais usam provedor e reconhecimento de voz simulados, identificados como testes; não equivalem à validação de uma conta OpenAI real.

## Pastas mensais

**Notas fiscais** e o histórico de cada cliente mostram **Pastas por mês**, com mês/ano, quantidade e, para NFS-e, soma dos documentos. A contagem usa todo o conjunto da empresa, não apenas a página carregada. Canceladas permanecem visíveis e a soma não representa recebimentos. O botão **Todas as notas** limpa o filtro e escolher outra pasta volta à primeira página. Há seleção de ano quando necessário.

O mês segue `authorizedAt` em `America/Sao_Paulo`; se não houver data de autorização, usa `createdAt`, como no histórico anterior. O histórico do cliente preserva preparações/rascunhos visíveis e indica esse critério. NF-e de produtos possui pastas separadas por ambiente, inclusive documentos ainda em preparação. Não há movimentação física de arquivos nem alteração das notas existentes.

Rotas de consulta:

- `GET /api/invoices/issued/months` e `GET /api/invoices/issued?month=AAAA-MM&page=…`.
- `GET /api/customers/:id/invoices/months` e histórico do cliente com `month`.
- `GET /api/nfe-homologation/documents/months` e `GET /api/nfe-production/documents/months`; listagem de cada ambiente aceita `month`.

As agregações PostgreSQL filtram organização, exclusão lógica, status e ambiente pertinentes. A seleção mensal usa limites civis de Brasília, incluindo mudanças históricas de horário de verão. O acesso a outro cliente/empresa continua vedado. Os downloads PDF/XML mantêm seus controles existentes.

## NF-e da Fulltech

Em 02/12/2026, o responsável confirmou Simples Nacional. O cadastro foi atualizado com auditoria somente nesse campo. A IE encontrada contém o texto “São Paulo”, sem um número válido. O responsável pediu deixar a homologação para depois. A consulta de status tentada anteriormente não confirmou conexão (`nfe-status-unreachable`); não foi criada, assinada ou transmitida nenhuma NF-e e não foi alterado nenhum bloqueio de produção/homologação.

## Verificações

Testes unitários: contrato OpenAI com origem fixa, esquema sem ferramentas, respostas incompletas/hostis, erro sem segredo, cifra autenticada e limites mensais com fuso de Brasília. Testes com banco isolado: conexão compartilhada sem exposição de chave, autorização da proprietária, troca concorrente, quota, propostas privadas, papel de consulta sem criação, idempotência da confirmação e pastas que atravessam páginas/meses/ambientes. Conferir também a interface em 1440px/390px, microfone simulado, campos protegidos, confirmação obrigatória e ausência de transmissão.

Referências: [Quickstart da OpenAI](https://developers.openai.com/api/docs/quickstart), [respostas estruturadas](https://developers.openai.com/api/docs/guides/structured-outputs), [modelo configurado por padrão](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
