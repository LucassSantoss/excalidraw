# API local do Excalidraw Notes

Servidor HTTP com o SQLite embutido do Node (`node:sqlite`). É a mesma API que a galeria e o editor usam, então scripts e agentes podem criar e ler notas por ela, sem controlar a interface.

Nunca escreva direto no `notes.db`: o servidor mantém o banco aberto em modo WAL, e as regras abaixo ficam no código do servidor (`domain/` e `application/`).

## Onde o servidor roda

| Modo | Endereço | Banco padrão |
| --- | --- | --- |
| App de desktop | `http://127.0.0.1:43117` | `notes.db` na pasta de dados do app: `~/Library/Application Support/Excalidraw Notes/` (macOS), `%APPDATA%\Excalidraw Notes\` (Windows), `~/.config/Excalidraw Notes/` (Linux) |
| `pnpm start:notes` | `http://localhost:5001` (`PORT`, `HOST`) | `data/notes.db` |
| `pnpm start` (Vite) | `http://localhost:3001` (`VITE_APP_PORT`) | `data/notes.db` |

`NOTES_DB_PATH` troca o arquivo do banco em todos os modos.

Se a porta 43117 estiver ocupada, o app de desktop usa uma porta aleatória. Para encontrá-la:

```bash
lsof -nP -iTCP -sTCP:LISTEN -c Excalidra -a    # macOS
ss -ltnp | grep excalidraw-note                # Linux
```

No Windows, no PowerShell: `Get-NetTCPConnection -State Listen -OwningProcess (Get-Process "Excalidraw Notes").Id`.

Não há autenticação: por padrão o servidor só aceita conexões da própria máquina. Erros retornam `{ "error": "mensagem" }` com o status HTTP correspondente.

## Rotas

### Notas

| Método | Rota | Corpo | Resposta |
| --- | --- | --- | --- |
| GET | `/api/notes` |  | resumos, do mais recente ao mais antigo |
| POST | `/api/notes` | `{ title?, folderId? }` | 201, resumo da nota vazia |
| DELETE | `/api/notes` | `{ ids: string[] }` | `{ deleted }`; manda todas para a lixeira, ou nenhuma |
| GET | `/api/notes/search?q=&folder=&limit=` |  | até 30 resumos (ou até `limit`, no máximo 1000) com `matchedIn` (`title`, `content`, `attachment` ou `null`) e `snippet`; achado num cartão ou página de PDF, também `attachment` (`elementId`, `kind` `card` ou `pdf`, `name`, `page`); sem `q`, as notas mais recentes. Com `folder`, só as notas daquela pasta e das pastas dentro dela (`favoritas`: as notas com estrela); pasta que não existe: 404 |
| GET | `/api/notes/daily?date=YYYY-MM-DD` |  | resumo da nota do dia, ou `null` se ainda não existe |
| POST | `/api/notes/daily` | `{ date: "YYYY-MM-DD", title? }` | resumo da nota do dia, criada se preciso |
| GET | `/api/notes/:id` |  | resumo com `elements`, `appState` e `files` |
| PUT | `/api/notes/:id` | `{ title?, folderId?, isFavorite?, elements?, appState?, files?, thumbnail?, baseUpdatedAt? }` | resumo atualizado; 409 se a nota mudou desde `baseUpdatedAt` |
| DELETE | `/api/notes/:id` |  | 204; a nota vai para a lixeira (some das listas, da busca e do mapa) |
| GET | `/api/notes/trash` |  | resumos das notas na lixeira, com `deletedAt` e `deletedDailyDate`; as com mais de 30 dias são apagadas de vez |
| DELETE | `/api/notes/trash` |  | 204; esvazia a lixeira |
| POST | `/api/notes/:id/restore` |  | resumo da nota de volta na pasta dela (a nota do dia volta a ser do dia, se ele estiver livre); 404 se não estiver na lixeira |
| DELETE | `/api/notes/:id/forever` |  | 204; apaga de vez uma nota da lixeira; 404 se não estiver nela |
| POST | `/api/notes/:id/duplicate` |  | 201, resumo da cópia |
| GET | `/api/notes/graph` |  | `{ notes, links }`: o mapa das notas, todos os resumos (com `dailyDate`) e as ligações por `@` |
| GET | `/api/notes/:id/backlinks` |  | resumos das notas que citam esta com `@`, com `dailyDate`, `mentions`, `snippet` e `ambiguous` |
| GET | `/api/notes/:id/thumbnail` |  | PNG, ou 404 se não houver |
| PUT | `/api/notes/:id/thumbnail` | `{ thumbnail, baseUpdatedAt? }` | resumo; grava só a miniatura, sem alterar `updatedAt` |

Os resumos trazem `isFavorite` (marcada com a estrela na galeria), `hasThumbnail`, `needsThumbnail` (a cena mudou sem miniatura nova, como num `PUT` de `elements` sem `thumbnail`) e `thumbnailVersion` (aumenta a cada miniatura salva; a interface usa na URL da imagem).

A busca procura cada palavra de `q` no título e nos textos do desenho (textos e nomes de frames, sem os apagados), sem diferenciar maiúsculas nem acentos. Os títulos que contêm `q` vêm primeiro, depois os que contêm todas as palavras, depois as notas encontradas pelo conteúdo, e dentro de cada grupo as mais recentes.

`/backlinks` lista as notas que citam a nota com `@Título` (ou `@titulo-em-slug`, ou um link escolhido nas sugestões do `@`), seguindo as mesmas regras do editor (`domain/noteMentions.mts`). A própria nota e os textos apagados ficam de fora. Vêm primeiro as notas diárias, do dia mais novo para o mais antigo, depois as outras, das editadas mais recentemente. Cada uma traz `mentions` (quantas vezes cita), `snippet` (`{ before, mention, after }`, o texto em volta da primeira citação, numa linha só) e `ambiguous` (a citação foi digitada com um título que outras notas também têm, então pode ser de qualquer uma delas). Responde 404 se a nota não existe.

`/graph` é o que o **Mapa das notas** desenha. `notes` traz todas as notas, das editadas mais recentemente para as mais antigas, com `dailyDate`. `links` traz uma ligação por par de notas e direção: `{ source, target, mentions, ambiguous }`, onde `source` é a nota que tem o `@` e `target` a nota citada, com as mesmas regras do `/backlinks`. Uma citação digitada com um título que várias notas têm liga a nota a todas elas, com `ambiguous: true`. Uma nota citando a si mesma não conta.

No `PUT`:

- Cada campo enviado substitui o valor atual. `elements` é a cena inteira, não um acréscimo.
- Enviar `elements` remove as imagens que nenhum elemento referencia mais.
- `files` só precisa trazer imagens novas. Um `id` que já existe na nota é ignorado.
- `thumbnail` é um data URL PNG, ou `null` para limpar.
- `folderId` move a nota e não altera `updatedAt`.
- `isFavorite` (`true` ou `false`) marca ou desmarca a nota como favorita e também não altera `updatedAt`.
- `baseUpdatedAt` é o `updatedAt` da versão em que as mudanças foram feitas. Se a nota mudou desde então, o `PUT` é recusado com 409 (`note was changed elsewhere`) e nada é gravado. Sem ele, o `PUT` sempre grava.

### Pastas, biblioteca e cores

| Método | Rota | Corpo |
| --- | --- | --- |
| GET, POST | `/api/folders` | POST: `{ name, parentId? }` (`parentId` cria a pasta dentro de outra) |
| PUT, DELETE | `/api/folders/:id` | PUT: `{ name?, parentId? }` (`parentId` move a pasta; `null` leva para a raiz) |
| POST | `/api/folders/templates` | devolve a pasta **Modelos** (`kind: "templates"`), criando-a se ainda não existir |
| GET, PUT | `/api/library` | PUT: `{ libraryItems: [...] }` |
| GET | `/api/color-defaults` |  |
| PUT | `/api/color-defaults/:slot` | `{ defaults: (string \| null)[] }` |

Pastas podem ficar dentro de pastas (`parentId`, `null` na raiz). Uma pasta não pode ir para dentro dela mesma nem de uma pasta que está dentro dela (400). A pasta de notas diárias (`kind: "daily"`) fica na raiz, só aceita notas diárias, não guarda pastas (403) e não pode ser renomeada, movida nem apagada. Ela continua no banco quando fica vazia; só a galeria deixa de mostrá-la. Apagar uma pasta não apaga nada do que está dentro: as notas e as pastas dela sobem um nível, para a pasta de cima (ou para a raiz).

A pasta **Modelos** (`kind: "templates"`) guarda os modelos de nota: notas comuns que a galeria oferece no botão **Nova nota ▾** e que o editor cria em **Salvar como modelo**. Como a de notas diárias, fica na raiz, não guarda pastas e não pode ser renomeada, movida nem apagada; notas diárias não entram nela (403). Criar uma nota a partir de um modelo acontece no app: ele copia a cena do modelo para uma nota nova, trocando `{data}` nos textos pela data do dia.

A pasta **Favoritas** não existe no banco nem em `/api/folders`: a galeria lista nela as notas com `isFavorite` de todas as pastas, e a mostra só enquanto houver alguma.

### Imagens da web (cartões de texto)

| Método | Rota | Resposta |
| --- | --- | --- |
| GET | `/api/web-image?url=<endereço>` | a imagem, com o seu `Content-Type` |

O app usa esta rota quando um `.md` arrastado para uma nota cita uma imagem da web (`![...](https://...)`): a página do app não consegue ler imagens de outros sites, então o servidor busca a imagem e o cartão guarda uma cópia dela. Só responde a pedidos com o cabeçalho `X-Notes-App: 1` (403 sem ele), só para endereços `http`/`https` fora deste computador e da rede local (403), só imagens (415) e até 15 MB (413). Se o site não responder ou der erro, 502.

### Backup do banco (exportar e importar)

| Método | Rota | Corpo | Resposta |
| --- | --- | --- | --- |
| GET | `/api/database/export` |  | o banco inteiro, um arquivo SQLite (`excalidraw-notes_AAAA-MM-DD_HH-MM-SS.db`) |
| POST | `/api/database/inspect` | o arquivo `.db`, cru | `{ imported, current }`: quantas notas e pastas (`{ noteCount, folderCount }`) há no arquivo e no banco atual; não altera nada |
| POST | `/api/database/import` | o arquivo `.db`, cru | `{ imported, previous, backupFile }`; substitui todos os dados |

A galeria usa essas rotas no botão de engrenagem (**Configurações → Backup das notas**).

- O export é uma cópia consistente (`VACUUM INTO`), com o que ainda está no WAL: um arquivo só, que pode ser aberto por qualquer cliente SQLite.
- O import substitui tudo: notas (com imagens e miniaturas), pastas, biblioteca e cores padrão. Antes, grava uma cópia do banco atual em `backups/notes-antes-da-importacao_<data>.db`, na pasta do banco (no app de desktop, a pasta `backups` ao lado do `notes.db`), e devolve o caminho em `backupFile`. Para desfazer, importe essa cópia. As cópias não são apagadas.
- O arquivo precisa ser um banco SQLite íntegro com a tabela `notes`; senão, 400 e nada muda. Bancos de versões antigas do app são migrados como na abertura, e uma cópia direta do `notes.db` (em modo WAL) também serve.
- A troca é atômica: ou entram todos os dados do arquivo, ou nenhum. Um editor aberto em outra janela não vê a troca; feche as notas antes de importar.

## Organização do código

```
notes-server/
├── notesApi.mts        monta as camadas: banco → repositórios → serviços → HTTP
├── createServer.mts    servidor completo: arquivos do app + API
├── server.mts          `pnpm start:notes`
├── domain/             tipos e regras, sem HTTP nem SQL
├── application/        casos de uso (serviços) e as interfaces dos repositórios (`ports.mts`)
├── infrastructure/
│   └── sqlite/         banco (esquema, migrações, transações) e repositórios
└── presentation/
    └── http/           rotas, leitura do corpo, erros → status HTTP, arquivos estáticos
```

- `domain/` lança `NotFoundError`, `InvalidInputError`, `ForbiddenError` e `ConflictError`. `presentation/http/http.mts` converte esses erros em 404, 400, 403 e 409.
- `notesApi.mts` e `createServer.mts` são as entradas usadas pelo Vite (`vite.config.mts`), pelo app de desktop (`desktop/`) e pelos testes. O Vite só carrega a API ao servir o app: o build não depende do banco nem do `node:sqlite`.
- Os testes das rotas ficam em `excalidraw-app/tests/notesApi.test.ts`.
- O Node roda estes arquivos removendo só os tipos. Por isso não use `enum`, `namespace` nem propriedades no construtor (`constructor(private x)`), e importe outros arquivos com a extensão `.mts`.

## Mudanças feitas por fora da interface

A interface não recebe aviso de alterações feitas pela API:

- **Galeria:** busca a lista ao ser aberta, depois de cada ação feita nela e quando a janela volta ao foco. Uma nota criada por fora aparece quando você volta para o app, sem recarregar.
- **Editor:** a cena fica em memória e ele não mostra um `PUT` externo. Mas o editor salva com `baseUpdatedAt`: na edição seguinte, o servidor recusa o salvamento e o editor avisa que a nota foi alterada em outro lugar, com as opções de recarregar, salvar as alterações dele como cópia ou gravar por cima. Para evitar esse aviso, prefira criar uma nota nova ou gravar em notas fechadas.
- **Miniatura:** é gerada pelo editor ao fechar uma nota alterada e, para as notas com `needsThumbnail`, pela galeria, em segundo plano. Uma nota criada pela API ganha miniatura assim que a galeria é aberta, sem precisar enviar `thumbnail`.

## Exemplo

```bash
BASE=http://127.0.0.1:43117

ID=$(curl -s -X POST "$BASE/api/notes" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Minha nota"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')

curl -s -X PUT "$BASE/api/notes/$ID" \
  -H 'Content-Type: application/json' \
  -d @cena.json
```

Em `cena.json`, envie `{ "elements": [...], "appState": { "scrollX": 40, "scrollY": 110, "zoom": { "value": 0.7 } } }`. O `appState` define a vista inicial.

## Formato dos elementos

Os elementos seguem os tipos de `packages/element/src/types.ts` e são normalizados ao carregar por `packages/excalidraw/data/restore.ts`. Os pontos que mais causam erro:

- **Fontes** (`fontFamily`): `5` Excalifont, `6` Nunito, `8` Comic Shanns.
- **Texto dentro de forma:** o texto tem `containerId` apontando para a forma, e a forma lista `{ id, type: "text" }` em `boundElements`.
- **Setas ligadas:** `startBinding` e `endBinding` são `{ elementId, fixedPoint: [fx, fy], mode: "orbit" }`, com `fx` e `fy` entre 0 e 1. A forma lista `{ id, type: "arrow" }` em `boundElements`.
- **`index`:** pode ser `null`; o índice é recalculado ao carregar.
- **Slides:** cada `frame` (com `name`) é um slide da apresentação. A ordem é a do `name`, alfabética e numérica ("Slide 2" antes de "Slide 10"), a menos que os frames tragam `customData: { presentationOrder: 0 }`, `1`, `2`…; os frames sem esse campo vêm depois, por nome. Os elementos de um slide têm `frameId` apontando para o frame.

Ao mudar rotas ou esses comportamentos, atualize este arquivo.
