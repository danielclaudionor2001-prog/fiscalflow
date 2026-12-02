# Registro histórico: primeira etapa de NF-e em SC

> O texto abaixo registra a implementação inicial, restrita à homologação de SC. O escopo atual inclui SP e preparação de produção com bloqueios independentes; consulte [NF-e de produtos — implementação atual](NFE-PRODUTOS.md). As afirmações de ausência de transporte de produção abaixo correspondem à etapa antiga.

## Escopo implementado

O fluxo existente de NFS-e Nacional deriva o município do prestador de `Organization.cityIbgeCode`; não há restrição a São Paulo. O teste local `NFS-e local signing and official XSD validation also support Balneário Piçarras SC` assina uma DPS fictícia com município 4212809 e `tpAmb=2`, valida o XSD e verifica a assinatura. Isso **não comprova** o credenciamento nem a aceitação pela SEFIN de uma empresa real.

O primeiro componente de NF-e modelo 55 é uma **consulta de conexão e disponibilidade**, sem emissão. Em Certificados, empresas cadastradas com UF SC e município IBGE iniciado por 42, com cofre habilitado, A1 vigente e acesso de proprietário, veem **Testar conexão NF-e (homologação)**. A consulta envia somente `consStatServ`, versão 4.00, `tpAmb=2`, `cUF=42`, `xServ=STATUS`, ao serviço oficial de homologação SVRS. Não recebe parâmetros de ambiente, endpoint, XML de nota ou dados de destinatário.

`POST /api/certificates/nfe-homologation-status` exige corpo `{}`, HTTPS, sessão de proprietário, organização ativa, `If-Match` com a versão do certificado e A1 da mesma empresa. Registra `NFE_HOMOLOGATION_STATUS` na auditoria antes da tentativa. Limite de uma tentativa a cada três minutos por empresa. O cofre abre a credencial somente no servidor; a conexão e a validação da cadeia/titularidade ocorrem no worker. Segredos e XML bruto não retornam ao navegador. Falhas não criam rascunhos, notas ou permissões de produção.

O retorno `107` significa serviço em operação, **não autorização de NF-e, habilitação cadastral nem credenciamento do contribuinte**. Outros códigos aparecem como indisponibilidade/rejeição. O parser recusa ambiente de produção, UF divergente, SOAP inválido, duplicidade dos campos usados, DTD/entidades, UTF-8 inválido e respostas maiores que 32 KiB. A conexão usa TLS com validação do servidor, prazo de 20 segundos, sem redirecionamento.

## NF-e modelo 55: fluxo implementado

O menu **Fiscal → NF-e de produtos · testes** permite criar um documento de teste, revisar, assinar com o A1 da empresa e baixar o XML e a prévia do DANFE. Quando o envio de homologação estiver habilitado no servidor, o proprietário pode confirmar o envio de um único documento, consultar o resultado e baixar o XML processado e o DANFE com o protocolo confirmado. A implementação foi validada com certificados e respostas sintéticos em testes locais; a homologação externa com a empresa de Piçarras ainda não foi executada.

O formulário inicial atende vendas internas em SC por Simples Nacional/MEI, com emissão em 2026, CFOP 5101/5102, CSOSN 102/103/300/400 (MEI: 102), PIS/COFINS no grupo NT e sem crédito, ST, IPI, desconto ou frete. Os códigos são escolhidos explicitamente pelo operador, sem estimativa de enquadramento. Valores usam centavos e quantidades de até quatro casas, com arredondamento por item, sem ponto flutuante. O teste é sem pagamento (`tPag=90`), não gera boleto e não altera estoque ou vendas.

Para outro regime, período, operação ou grupo tributário, a tela permite **importar XML NF-e 4.00 de homologação ainda não assinado**, com os dados fiscais revisados. O importador exige CNPJ do emitente igual ao da organização e CPF/CNPJ do destinatário igual ao cliente selecionado. O nome do destinatário é a expressão oficial de homologação. Não converte XML de produção em teste. O A1 assina o conteúdo integral e o XSD oficial valida todos os grupos antes de permitir transmissão. A importação não calcula impostos omitidos e não garante que a SEFAZ aceitará o enquadramento.

O DANFE é A4 retrato, tem chave com Code 128, identificação do emitente/destinatário, CRT, totais, produtos, informações adicionais, paginação e marca de **homologação / sem valor fiscal**. Adota o bloco de totais IBS/CBS/IS e detalhes por item da NT 2026.010; alíquotas efetivas são impressas quando há redução, e os campos ausentes não recebem valores inventados. O campo ainda reservado ao regime de apuração IBS/CBS permanece em branco. Sem protocolo validado, a impressão é identificada como **PRÉVIA NÃO AUTORIZADA**. O PDF é gerado localmente a partir do XML persistido, sem serviço externo de conversão. A dependência `bwip-js` gera o código de barras sem acesso à rede.

Produção, contingência, NF-e de entrada/devolução/complementar, DANFE paisagem e NFC-e modelo 65/PAF-NFC-e não fazem parte deste módulo. Cancelamento, CC-e e inutilização estão disponíveis exclusivamente para homologação, conforme a seção abaixo. O suporte a um grupo no XSD não equivale à validação de todas as suas regras de negócio; cada operação deve ser homologada com os dados fiscais reais confirmados.

## Preparação da empresa e eventos de teste

O painel **Preparação da empresa** usa somente dados do tenant e metadados do A1 para mostrar CNPJ, UF/município, endereço/CEP, IE, regime, cofre e validade. Não consulta credenciamento, não expõe credenciais e mantém `productionEnabled=false`, `accreditation=NOT_VERIFIED` e `pafNfce=NOT_VERIFIED`. Cadastro local completo e status 107 do serviço não comprovam habilitação do contribuinte. O proprietário pode preparar documentos antes de cadastrar o A1; assinatura e transmissão continuam exigindo o certificado vigente.

O catálogo sugere código, nome, unidade, valor, NCM, CFOP e CSOSN compatíveis com o formulário simplificado. Não estima origem, PIS/COFINS ou alíquotas. Um produto com parâmetros fora desse escopo exige **Importar XML**, preservando a tributação revisada. A conferência mostra CRT, ICMS, ST, CST/classificação do IBS/CBS, totais IBS/CBS/IS e total líquido quando presentes no XML. Campos ausentes aparecem como ausentes, não como imposto zero. O formulário não calcula tributos de regime normal, ST ou RTC e continua restrito a 2026; outros casos usam XML revisado e assinatura/validação oficial.

**Eventos de homologação** permite ao proprietário preparar e assinar:

- Cancelamento de NF-e já autorizada em homologação, com justificativa e protocolo original.
- CC-e da mesma NF-e, com confirmação dos limites legais, texto integral e sequência de 1 a 20. Não altera XML autorizado nem calcula tributos.
- Inutilização de uma faixa de até 10.000 números de teste, sem documentos ou reservas sobrepostos. A reserva ocorre na preparação e não é reutilizada por criação ou importação de NF-e. A numeração é separada da produção.

As ações persistem em `NfeHomologationAction`, com ambiente restrito no banco, vínculo composto com documento/organização, identificador único e auditoria. Todas as mutações exigem OWNER, HTTPS, organização ativa e, nas operações com A1, certificado atual. A revisão e o download de XML são permitidos aos papéis de consulta. A assinatura ocorre no worker, validando XSD genérico atual e detalhe específico de evento, e não transmite nada.

O mesmo `NFE_HOMOLOGATION_ENABLED=false` bloqueia o envio e as consultas remotas de documentos e eventos. Quando autorizado futuramente, o botão exige confirmação exclusiva do evento. Uma reserva durável precede qualquer primeiro POST. Eventos ambíguos só são recuperados por consulta da chave, comparando conteúdo original, chave, tipo, sequência, ambiente e protocolo. Inutilização ambígua fica pendente de conferência no portal da SEFAZ: não existe recuperação automática implementada nem reenvio. A aceitação depende da SEFAZ, inclusive prazos e regras do cancelamento. Cancelamento confirmado marca o documento como `CANCELLED` e o DANFE como cancelado em homologação; preserva XML/protocolo originais e o XML processado do evento.

Antes de produção, a contabilidade deve confirmar IE/credenciamento e o enquadramento em PAF-NFC-e. A [Portaria SEF 048/2010](https://legislacao.sef.sc.gov.br/html/portarias/2010/port_10_048.htm) diferencia testes com IE ativa do acesso à produção e orienta consulta/solicitação pelo SAT. O [RICMS/SC, Anexo 11, art. 94, § 8º e art. 95-B](https://legislacao.sef.sc.gov.br/html/regulamentos/icms/ricms_01_11.htm) exige atenção ao PAF-NFC-e quando aplicável. Este módulo não substitui esse enquadramento nem implementa/declara homologação de PAF. A empresa de CNPJ 46.869.845/0001-19 ainda depende de cadastro/A1 acessíveis e do teste externo; o desenvolvimento não cadastra dados fiscais por suposição e não ativa produção.

## Segurança, estados e prevenção de duplicidade

- `NfeHomologationDocument` é separado de `Invoice`, NFS-e, cobranças e estoque. Possui organização obrigatória, chave estrangeira composta do cliente e unicidade por organização/idempotência, série/número e chave. O banco aceita apenas ambiente `HOMOLOGATION` e chave de NF-e 55 de SC.
- A preparação usa trava transacional por empresa para reservar a numeração e devolver a mesma preparação em solicitações repetidas idênticas. Não reaproveita números por exclusão. Documentos de teste não têm endpoint de exclusão nesta etapa.
- Assinatura, envio e consulta exigem proprietário, HTTPS, organização ativa, versão atual do documento, A1 válido e trilha de auditoria. Não retornam chave privada ou senha. A assinatura acontece no worker do cofre. Um documento pode ser assinado novamente com um A1 renovado somente antes de qualquer tentativa de envio.
- O envio exige `confirmHomologation=true`. Faz consulta da chave antes da primeira transmissão. Só uma resposta `217` sem protocolo permite reivindicar a primeira tentativa; a reserva é persistida antes de enviar. Uma reserva anterior nunca permite outro POST de autorização.
- Timeout, retorno ambíguo ou duplicidade ficam pendentes de consulta. O botão **Consultar resultado · sem reenviar** não envia lote, mesmo que a chave ainda não seja encontrada. Não há retry automático de autorização.
- A autorização só é aplicada após conferir ambiente, chave, assinatura original, digest e protocolo, validando o `nfeProc` no XSD. Um protocolo de outra nota/digest não autoriza o documento. A consulta pode usar o A1 renovado da mesma empresa sem alterar a nota já assinada.
- O transporte fixa host, caminho, SOAP 1.2, TLS e ambiente. Não aceita URL ou ambiente do navegador e não segue redirecionamentos. `NFE_HOMOLOGATION_ENABLED` não habilita produção; não existe transporte NF-e produtivo neste módulo.

## Passo a passo quando o acesso à empresa estiver disponível

1. Conferir Organização e Clientes: CNPJ, UF SC, município IBGE, endereços, CEP, inscrição estadual e regime. Cadastrar o A1 vigente pelo campo seguro em Certificados.
2. Usar a consulta de status da SEFAZ em Certificados, lembrando que `107` não comprova credenciamento do contribuinte.
3. Abrir **Fiscal → NF-e de produtos · testes → Novo teste** ou **Importar XML**. Selecionar cliente e informar os dados fiscais confirmados. Clicar em **Preparar para revisão · sem enviar**.
4. Revisar emitente, destinatário, produtos, valor, série/número e chave. Baixar a prévia do DANFE e o XML para conferência.
5. Clicar em **Assinar com A1 · sem enviar**. Se o XSD recusar o documento, corrigir os dados de origem e preparar outro teste; não há edição do XML assinado pela interface.
6. Somente quando o responsável estiver pronto para o teste externo, habilitar `NFE_HOMOLOGATION_ENABLED=true` no servidor. Conferir novamente o documento, marcar a confirmação e clicar em **Enviar somente para homologação**.
7. Conferir retorno/protocolo. Se o resultado for incerto, usar apenas **Consultar resultado · sem reenviar**. Com autorização confirmada, baixar o XML processado e o DANFE de homologação.

## Dados necessários para concluir o teste da empresa

1. Acesso autorizado à empresa no Fiscal Floow e A1 vigente do próprio CNPJ, cadastrado pelo campo seguro.
2. Cadastro confirmado: município, UF, endereço, inscrição municipal, regime tributário e, para o escopo atual da NF-e, inscrição estadual ativa. Conferir credenciamento de produção e enquadramento PAF-NFC-e com a contabilidade; não tratar inscrição ou A1 como prova de habilitação. Não inferir regime apenas do nome empresarial.
3. Para serviços: confirmar o emissor aplicável à empresa (SEFIN Nacional ou integração municipal), código nacional/complemento municipal/NBS quando exigidos, tributação e retenções. A consulta do portal e a existência de A1 não bastam para comprovar a autorização via API.
4. Para mercadorias: definir produto e operação de teste, NCM, CFOP, origem, CST/CSOSN, unidades, quantidades, valores e tributação aplicável, inclusive RTC quando exigida pelo leiaute vigente. Confirmar os dados fiscais com o responsável da empresa/contabilidade; não copiar o serviço ou tributação de outro tenant.
5. Testar a conexão e o ciclo de autorização acima com o A1 correto. Conferir o DANFE contra o XML e as regras da operação antes de considerar a homologação concluída. Não habilitar produção nesta tarefa.

## Aplicação e validação técnica

As migrações aditivas `..._nfe_status` e `..._nfe_homologation` acrescentam valores à auditoria e criam uma tabela nova com restrições de escopo, ambiente, numeração e estado, preservando os dados existentes. Executar a geração do Prisma e aplicar as migrações antes de iniciar a API nova. Os esquemas originais PL 010h v1.03, publicados em 13/11/2026, estão versionados com sua procedência em `apps/api/fiscal-schemas/nfe-010h-v1.03/SOURCE.md`. Nenhuma migração de produção foi executada durante o desenvolvimento desta etapa.

```powershell
npm run db:generate
npm run db:deploy
npm run typecheck
npm test
npm run test:db
npm run build
```

Com `DATABASE_URL` apontando exclusivamente para banco **isolado de testes**, os testes NF-e em `registrations.test.ts` verificam escopo, papéis, HTTPS, assinatura com o worker real, confirmação, importação, concorrência de numeração/envio, timeout, recuperação, XML/PDF e ausência de notas/boletos/movimentos reais. Os testes `nfe.test.ts` e `nfe-status.test.ts` usam certificados efêmeros, respostas locais e rede simulada. A interface foi conferida em 1440px e 390px, sem envio, inclusive o download. O DANFE foi renderizado e conferido com um produto e com 100 produtos em várias páginas. Nenhum desses resultados equivale à homologação externa.

O envio vem desligado em `.env.example` e `render.yaml`. Para a publicação inicial, conservar `NFE_HOMOLOGATION_ENABLED=false`. O startup existente do Render aplica as migrações antes de iniciar a API. Nenhuma chave ou credencial nova é necessária além do cofre já existente e do A1 da própria empresa. Não é preciso habilitar as opções de produção da NFS-e para testar NF-e.

## Referências oficiais consultadas

- [SVRS: serviços NF-e e endereços de homologação](https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos).
- [Pacote oficial de esquemas PL 010h v1.03](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YhWikFoTxUo%3D).
- [MOC: autorização de NF-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/NFeAutorizacao.html).
- [SVRS: manuais e NT 2026.010 do DANFE](https://dfe-portal.svrs.rs.gov.br/NFe/Documentos).
- [MOC: consulta de status de serviço](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/NFeStatusServico.html).
- [NT 2016.002: Web Services 4.00 e parâmetros SOAP](https://www.nfe.fazenda.gov.br/Portal/exibirArquivo.aspx?AspxAutoDetectCookieSupport=1&conteudo=mITbhYamFQU%3D).
- [Portal NF-e: DANFE e representação gráfica](https://www.nfe.fazenda.gov.br/portal/perguntasFrequentes.aspx?tipoConteudo=7w14caCnJ6E%3D).
- [NFS-e Nacional: perguntas frequentes e regras de utilização](https://www.gov.br/nfse/pt-br/perguntas-frequentes/teste-do-perguntas).
- [Balneário Piçarras: emissão de NFS-e](https://balneariopicarras.atende.net/autoatendimento/servicos/emissao-de-nfse).
