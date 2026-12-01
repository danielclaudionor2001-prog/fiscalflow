# Esquemas oficiais de eventos e inutilização da NF-e

Consultados em 01/12/2026 no [Portal Nacional: Esquemas XML](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=BMPFMBoln3w%3D).

- [Pacote 010d v1.01 — NT 2026.004, eventos e serviços](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=FOEnx2KAsCk%3D), publicado em 08/06/2026. SHA-256 do ZIP: `CC50170B276C23BDAB88650E1C68A46FDC707C8E810664452BBA974CF744E7DB`. `PL_Evento.zip` fornece o leiaute genérico atual de eventos; `PL_010d_NT2026.004.zip` fornece o leiaute de inutilização e suas dependências.
- [Detalhe do cancelamento, atualização de 21/12/2018](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=0Yynu2Ck%2BbM%3D). SHA-256 do ZIP: `71CCD5FCC48F9604A2A8965146DF45E3B73E96E87942AB3391BE0D55CC0DF718`.
- [Detalhe da CC-e v1.01, publicado em 30/05/2014](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=%2B0MSTVshMl8%3D). SHA-256 do ZIP: `C300695AE3344DCB0C000EC806559E7392C54F7BE99599274965050112771F77`.

Os XSDs são cópias sem modificação. A validação vincula as raízes aos tipos originais em memória. O leiaute genérico atual valida o envelope; os detalhes de cancelamento e CC-e são validados adicionalmente por `e110111_v1.00.xsd` e `e110110_v1.00.xsd`. O arquivo de tipos genéricos atual prevalece sobre a cópia antiga dos pacotes específicos. Resolução local, sem rede. A inclusão dos arquivos não habilita produção, credenciamento ou PAF-NFC-e.

Protocolos: [SVRS — endereços oficiais](https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos), [MOC — eventos](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/RecepcaoEventoGeral.html), [cancelamento](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/RecepcaoEventoCancelamento.html), [CC-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/RecepcaoEventoCartaCorrecao.html), [inutilização](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/NFeInutilizacao.html).
