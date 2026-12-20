# Excalidraw Notes (fork)

Fork do [Excalidraw](https://github.com/excalidraw/excalidraw) com uma **galeria de notas salva em SQLite** e um **app de desktop para macOS, Windows e Linux**. Tudo roda localmente, sem conta, nuvem ou plano pago.

- **Galeria de notas**: cria, busca, renomeia, duplica e exclui notas, com miniatura de cada desenho. Marque várias notas (Shift+clique seleciona um intervalo) para excluí-las de uma vez. A galeria se atualiza sozinha ao voltar para a janela
- **Busca rápida** (`Cmd+O` no macOS, `Ctrl+O` nos outros sistemas, ou o botão de busca; o atalho pode ser trocado na engrenagem da galeria, em **Configurações**): procura em todas as notas, pelo título, pelo texto escrito nos desenhos e pelo texto dos anexos (cartões de texto formatado e páginas de PDF), sem diferenciar maiúsculas nem acentos. Um resultado achado num anexo mostra de onde veio (como "lista.pdf · p. 2") e abre a nota já nessa página ou cartão. O texto de um PDF é lido quando ele é arrastado para a nota; PDFs anexados antes disso, ou escaneados (só imagem), não aparecem na busca. Digite "hoje" ou "today" para abrir a nota do dia, ou criá-la se ainda não existir
- **Pastas**: crie pastas e arraste as notas para dentro delas. Para tirar uma nota da pasta, arraste até "Minhas notas". Excluir uma pasta não apaga as notas; elas voltam para a raiz
- **Favoritas**: a estrela no canto do card favorita a nota. As favoritas aparecem primeiro em todas as listas e também na pasta fixa **Favoritas**, que reúne as de todas as pastas (arrastar uma nota até ela também favorita) e só aparece enquanto houver alguma
- **Nota diária**: o botão "Nota de hoje" (ou "hoje" na busca rápida) cria (ou reabre) a nota do dia, com um título como "Sexta-feira, 23 de outubro de 2026", na pasta fixa **Notas Diárias**. Essa pasta só aceita notas diárias; as outras notas ficam nas demais pastas. Ela some da galeria quando fica vazia e volta com a próxima nota do dia
- **Links entre notas**: escreva `@` num texto do desenho e escolha uma nota na lista (ou digite o título, como `@Reunião semanal`, ou `@reuniao-semanal`). O link aparece azul e sublinhado; `Cmd+clique` (ou `Ctrl+clique`) abre a nota. Um link escolhido na lista continua funcionando se a nota for renomeada. Se duas notas têm o mesmo título, o clique abre a busca para escolher; se a nota for excluída, o texto volta a ser normal
- **Notas que citam esta**: dentro de uma nota, o botão ↩ com um número, no campo do título, mostra as notas que a citam com `@` (as notas diárias primeiro, da mais nova para a mais antiga), com o trecho em volta da citação. `Cmd+Shift+B` (`Ctrl+Shift+B` no Windows e no Linux; dá para trocar em **Configurações**) abre a lista também. As setas escolhem e `Enter` abre a nota; voltar traz de volta para a nota citada, com a próxima da lista já selecionada
- **Mapa das notas**: o botão do mapa, no cabeçalho da galeria, ou **Mapa das notas** no menu da nota, mostra as notas como pontos e uma seta de cada nota para as que ela cita com `@`, com as pastas (quadrados ligados às notas delas) e uma estrela nas favoritas. Clicar numa nota aproxima nela e nas notas ligadas a ela e mostra o que ela cita e por quem é citada; clicar de novo, ou em **Abrir nota**, abre. Aberto de uma nota, começa nas notas a até duas ligações dela (**Esta nota**), e **Todas** mostra o resto. O mapa abre com as pastas, as cores (cada nota na cor da pasta de cima) e as notas sem ligação; os botões **Pastas**, **Cores** e **Sem ligação** desligam cada um enquanto o mapa estiver aberto; arrastar move as notas e rolar dá zoom
- **Endereços da web nas notas**: um endereço escrito ou colado num texto (`https://…`, `http://…` ou `www.…`) aparece azul e sublinhado, e `Cmd+clique` (ou `Ctrl+clique`) abre no navegador padrão. O ícone de link de uma forma (`Cmd+K`) também abre no navegador. O app só abre endereços `http` e `https`
- **Voltar e avançar** entre as notas abertas, como num navegador: `Cmd+Shift+[` e `Cmd+Shift+]` (`Ctrl+Alt+[` e `Ctrl+Alt+]` no Windows e no Linux), ou as setas ← → no topo da nota e da galeria, voltam para a nota ou a tela anterior e avançam de novo, valendo para links, busca e galeria. Os atalhos podem ser trocados por outras teclas ou pelos botões laterais do mouse em **Configurações** (no Mac, também quando um app de mouse como o Mac Mouse Fix troca os botões por um gesto de deslizar, ou como o Logi Options+ troca por `Cmd+[` e `Cmd+]`). Uma nota excluída nesse meio-tempo é pulada
- **Salvamento automático** no SQLite enquanto você desenha, incluindo imagens coladas. Se a mesma nota for alterada em outro lugar (outra janela ou a API), o editor avisa e oferece recarregar, salvar como cópia ou manter a sua versão
- **Apresentação** (menu `⋯` da barra de ferramentas): mostra os frames do desenho como slides, em tela cheia, a partir do slide em que você está. Em **Organizar slides**, arraste os slides para mudar a ordem ou exporte tudo como PDF
- **Cores padrão**: clique com o botão direito numa cor da faixa do seletor de cores e escolha **Definir como cor padrão**; ela vale para as notas novas
- **Biblioteca de formas** salva no mesmo banco e compartilhada entre as notas
- **App de desktop** (Electron) para macOS, Windows e Linux, que funciona offline

## Pré-requisitos

- [Node.js](https://nodejs.org) **24** ou mais novo (`node -v`)
- [pnpm](https://pnpm.io) 11: `corepack enable` (o Node já traz o corepack; ele instala a versão do pnpm que o projeto pede)
- [Git](https://git-scm.com) (no Windows, o [Git for Windows](https://gitforwindows.org))

O app de desktop é gerado no próprio sistema onde vai ser instalado: o de macOS num Mac com chip Apple (arm64), o de Windows num PC com Windows (x64) e o de Linux num Linux (x64).

## Instalação

```bash
git clone https://github.com/LucassSantoss/excalidraw.git
cd excalidraw

pnpm install                  # dependências do Excalidraw
pnpm --dir desktop install    # dependências do app de desktop (Electron)
```

Os comandos são os mesmos nos três sistemas. No Windows, rode no PowerShell ou no Git Bash.

> A pasta `desktop/` tem as dependências dela, separadas do resto do projeto. Por isso o segundo `install` é necessário.

## Como rodar

| Quero... | Comando | Resultado |
| --- | --- | --- |
| **Instalar o app** | `pnpm desktop:package` | Gera o instalador do sistema em que você está, em `desktop/release/`. Veja [Instalar o app](#instalar-o-app) |
| Abrir o app sem instalar | `pnpm desktop` | Abre a janela do app direto |
| Usar no navegador (desenvolvimento) | `pnpm start` | <http://localhost:3001>, recarrega ao editar o código |
| Usar no navegador (versão final) | `pnpm start:notes` | <http://localhost:5001> |

O `pnpm desktop:package` leva alguns minutos e, na primeira vez, baixa o Electron.

> Depois de atualizar o código (`git pull`), rode `pnpm install` antes de compilar: as dependências podem ter mudado. Sem isso, o build falha com erros de tipo em pacotes como o `@excalidraw/mermaid-to-excalidraw`.

## Instalar o app

Depois da [instalação](#instalação), rode `pnpm desktop:package` no sistema onde o app vai ser usado. Ele gera o instalador desse sistema em `desktop/release/`. Para atualizar o app depois de um `git pull`, rode `pnpm install` e `pnpm desktop:package` de novo e instale por cima: as notas ficam.

### macOS

Gera `Excalidraw Notes-<versão>-arm64.dmg`. Abra o arquivo e arraste o **Excalidraw Notes** para **Aplicativos**.

> O app é assinado só localmente (_ad-hoc_), sem certificado de desenvolvedor da Apple. No Mac onde foi gerado, ele abre normalmente. Em outro Mac, na primeira vez, clique com o botão direito no app e escolha **Abrir**.

Fechar a janela não encerra o app: ele continua no Dock, como os outros apps do Mac, e `Cmd+Q` sai.

### Windows

Gera `Excalidraw Notes Setup <versão>.exe`. Dê dois cliques nele: o app é instalado só para o seu usuário (sem pedir senha de administrador), em `%LOCALAPPDATA%\Programs\excalidraw-notes-desktop`, com atalhos no menu Iniciar e na área de trabalho, e abre em seguida.

> O instalador não tem assinatura digital. Na primeira vez, o Windows pode mostrar **O Windows protegeu o computador**: clique em **Mais informações** e depois em **Executar assim mesmo**.

Para desinstalar, vá em **Configurações > Aplicativos > Aplicativos instalados**, procure **Excalidraw Notes** e escolha **Desinstalar**. As notas não são apagadas.

### Linux

Gera dois arquivos; use um deles:

| Arquivo | Para | Como instalar |
| --- | --- | --- |
| `excalidraw-notes-<versão>-amd64.deb` | Ubuntu, Debian, Linux Mint, Pop!\_OS e outras baseadas em Debian | `sudo apt install ./desktop/release/excalidraw-notes-<versão>-amd64.deb` |
| `excalidraw-notes-<versão>-x86_64.AppImage` | Qualquer distribuição, sem instalar | `chmod +x excalidraw-notes-<versão>-x86_64.AppImage` e abra o arquivo |

- Com o `.deb`, o **Excalidraw Notes** aparece no menu de aplicativos e também abre pelo terminal com `excalidraw-notes`. Para desinstalar: `sudo apt remove excalidraw-notes` (as notas ficam).
- O AppImage precisa do FUSE 2 (no Ubuntu 24.04: `sudo apt install libfuse2t64`; nas versões anteriores, `libfuse2`). Sem ele, abra com `./excalidraw-notes-<versão>-x86_64.AppImage --appimage-extract-and-run`.
- No Ubuntu 23.10 ou mais novo, prefira o `.deb`: ele já configura a permissão do AppArmor de que o Electron precisa, e o AppImage pode fechar logo ao abrir por causa dessa restrição.

### Windows e Linux

- Fechar a janela encerra o app.
- Os atalhos usam `Ctrl` no lugar de `Cmd` (por exemplo, `Ctrl+O` para a busca).
- A barra de menu fica escondida, porque o editor tem a dele, mas os atalhos do menu continuam valendo: `Ctrl+R` recarrega a nota (por exemplo, para ver mudanças feitas pela API) e `Ctrl+W` fecha a janela.

## Onde ficam as notas

As notas **não vão para o repositório**: o banco está no `.gitignore`. Cada modo usa o próprio arquivo SQLite:

| Modo | Banco de dados |
| --- | --- |
| App no macOS | `~/Library/Application Support/Excalidraw Notes/notes.db` |
| App no Windows | `%APPDATA%\Excalidraw Notes\notes.db` |
| App no Linux | `~/.config/Excalidraw Notes/notes.db` |
| Navegador (`pnpm start` / `pnpm start:notes`) | `data/notes.db` (na raiz do repositório) |

Para fazer **backup** ou levar as notas para outro computador, copie o arquivo `notes.db`, de preferência com o app fechado, ou use **Backup das notas** na engrenagem da galeria (**Configurações**). O arquivo é o mesmo nos três sistemas: um backup feito no Mac abre no Windows e no Linux. Para usar outro arquivo, defina a variável `NOTES_DB_PATH`.

## Onde está o código

| Pasta | Conteúdo |
| --- | --- |
| `excalidraw-app/notes/` | Galeria, editor com salvamento automático, busca rápida e biblioteca no SQLite (React) |
| `excalidraw-app/notes-server/` | API local com o SQLite embutido do Node (`node:sqlite`), organizada em camadas. Rotas e organização no [README dela](excalidraw-app/notes-server/README.md) |
| `desktop/` | App de desktop (Electron) para macOS, Windows e Linux, que roda a API dentro do próprio app |
| `packages/excalidraw/` | O editor do Excalidraw, com as mudanças do fork listadas abaixo |

Links antigos do excalidraw.com (`#json=…`, `#room=…`) ainda abrem o app original do Excalidraw.

## Atualizar com o Excalidraw oficial

```bash
git remote add upstream https://github.com/excalidraw/excalidraw.git   # só na primeira vez
git fetch upstream
git merge upstream/master
pnpm install                  # o oficial muda dependências com frequência
pnpm --dir desktop install
pnpm test:typecheck && pnpm test:update
```

O fork mexe em alguns arquivos do editor (`packages/excalidraw/`), e é neles que os conflitos costumam aparecer:

- `components/Presentation/`: apresentação, organizar slides e PDF (código só do fork)
- `components/LayerUI.tsx`, `components/Toolbar.tsx`, `components/MobileToolbar.tsx`: entradas da apresentação na interface e no menu `⋯`
- `components/ColorPicker/` e `components/TopPicksDnD/TopPicksContextMenu.tsx`: cores padrão
- `components/App.viewport.ts` (`cancelTransition` público), `components/icons.tsx`, `index.tsx` e `types.ts` (props `colorTopPicksDefaults` e `onColorTopPicksDefaultsChange`)
- `locales/en.json` e `locales/pt-BR.json`: textos novos
- `packages/element/src/renderElement.ts` (desenho dos links dentro dos textos) e `packages/element/src/textLinks.ts` (código só do fork): links entre notas e endereços da web escritos nos textos
- Fora do editor: `excalidraw-app/vite.config.mts` (a API de notas no servidor do Vite) e `excalidraw-app/index.tsx`

## Integração contínua

Os workflows do GitHub Actions rodam no Node 24, porque o Node 20 não tem `node:sqlite`. O workflow **Stats** envia medições ao painel do Excalidraw+ e precisa de um segredo que só o repositório oficial tem, então só roda lá: no fork, os jobs aparecem como pulados (`if: github.repository == 'excalidraw/excalidraw'` em `stats.yml`; mantenha essa linha ao atualizar com o oficial). O workflow **Desktop packages** (`desktop-packages.yml`) roda nos PRs que mexem em `desktop/`: gera o instalador de cada sistema num Mac, num Windows e num Linux do GitHub, instala, abre o app e confere que ele salva uma nota. Os instaladores ficam para baixar na página da execução, em **Artifacts**, por 14 dias. Ele também pode ser rodado à mão em **Actions > Desktop packages > Run workflow**. Os títulos de PR seguem o padrão do oficial, com tipo e escopo, por exemplo `feat(app): …`, `fix(editor): …` ou `ci(repo): …`.

---

<a href="https://excalidraw.com/" target="_blank" rel="noopener">
  <picture>
    <source media="(prefers-color-scheme: dark)" alt="Excalidraw" srcset="https://excalidraw.nyc3.cdn.digitaloceanspaces.com/github/excalidraw_github_cover_2_dark.png" />
    <img alt="Excalidraw" src="https://excalidraw.nyc3.cdn.digitaloceanspaces.com/github/excalidraw_github_cover_2.png" />
  </picture>
</a>

<p align="center">
  <a href="https://excalidraw.com"><b>Excalidraw Editor</b></a> ·
  <a href="https://plus.excalidraw.com/docs/sdk">Documentation</a> ·
  <a href="https://www.npmjs.com/package/@excalidraw/excalidraw">npm</a> ·
  <a href="https://plus.excalidraw.com/blog">Blog</a> ·
  <a href="https://plus.excalidraw.com">Excalidraw+</a>
</p>

<p align="center">
  <a href="https://github.com/excalidraw/excalidraw/blob/master/LICENSE">
    <img alt="Excalidraw is released under the MIT license." src="https://img.shields.io/badge/license-MIT-blue.svg"  /></a>
  <a href="https://www.npmjs.com/package/@excalidraw/excalidraw">
    <img alt="npm downloads/month" src="https://img.shields.io/npm/dm/@excalidraw/excalidraw"  /></a>
  <a href="https://plus.excalidraw.com/docs/sdk/contributing">
    <img alt="PRs welcome!" src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=flat"  /></a>
  <a href="https://discord.gg/UexuTaE">
    <img alt="Chat on Discord" src="https://img.shields.io/discord/723672430744174682?color=738ad6&label=Chat%20on%20Discord&logo=discord&logoColor=ffffff&widget=false"/></a>
  <a href="https://deepwiki.com/excalidraw/excalidraw">
    <img alt="Ask DeepWiki" src="https://deepwiki.com/badge.svg" /></a>
  <a href="https://twitter.com/excalidraw">
    <img alt="Follow Excalidraw on Twitter" src="https://img.shields.io/twitter/follow/excalidraw.svg?label=follow+@excalidraw&style=social&logo=twitter"/></a>
</p>

An open source virtual whiteboard with a hand-drawn style, collaborative and end-to-end encrypted. Sketch diagrams, wireframes or whatever you like at [excalidraw.com](https://excalidraw.com), or embed the editor in your own app with the [`@excalidraw/excalidraw`](https://www.npmjs.com/package/@excalidraw/excalidraw) React component.

## Features

The Excalidraw editor (npm package) supports:

- 💯 **Free and open source**: MIT licensed.
- 🎨 **Infinite canvas**: zoom and pan without running out of room, with a minimap to find your way around.
- ✍️ **Hand-drawn style**: shapes, arrows and text that look sketched, with a choice of fonts, in light or dark mode.
- ⚒️ **Wide range of tools**: rectangle, diamond, ellipse, arrow, line, free-draw, text, sticky notes, frames, web embeds, laser pointer, eraser and more.
- ➡️ **Arrows that follow your shapes**: arrow binding, labeled arrows and elbow arrows.
- 🔀 **Flowcharts from the keyboard**: Ctrl/Cmd+arrow keys add the next node, Alt+arrow keys move between nodes.
- 🧜 **Mermaid diagrams**: paste a Mermaid definition and get shapes you can keep editing, with [Mermaid to Excalidraw](https://github.com/excalidraw/mermaid-to-excalidraw).
- 📊 **Charts**: paste spreadsheet data and get a bar, line or radar chart.
- 📷 **Images and shape libraries**: drop in images and crop them, and reuse shapes from [public libraries](https://libraries.excalidraw.com) or your own.
- 🔍 **Command palette and search**: run any action, or find text in the scene, from the keyboard.
- 🖼️ **Export to PNG, SVG and clipboard**: or save the drawing as an `.excalidraw` JSON file, an open format.
- 🌐 **Localization (i18n)**: translated by the community.
- 🏗️ **Customizable**: props, an imperative API and UI you can extend when you embed it.

## Excalidraw.com

The app hosted at [excalidraw.com](https://excalidraw.com) is a minimal showcase of what you can build with Excalidraw. Its [source code](https://github.com/excalidraw/excalidraw/tree/master/excalidraw-app) is part of this repository as well, and the app features:

- 📡 **PWA support**: works offline.
- 🤼 **Real-time collaboration**: draw together in the same scene.
- 🔒 **End-to-end encryption**: the server can't read what you draw.
- 💾 **Local-first**: autosaves to the browser.
- 🔗 **Shareable links**: export to a read-only link you can share with others.
- ✨ **Generative AI**: text to diagram and wireframe to code.

We'll be adding these features as drop-in plugins for the npm package in the future.

## Quick start

**Note:** the following instructions are for installing the Excalidraw [npm package](https://www.npmjs.com/package/@excalidraw/excalidraw) when integrating Excalidraw into your own app. To run the repository locally for development, please refer to our [Development Guide](https://plus.excalidraw.com/docs/sdk/development).

Use `npm`, `yarn` or `pnpm` to install the package.

```bash
npm install react react-dom @excalidraw/excalidraw
# or
yarn add react react-dom @excalidraw/excalidraw
# or
pnpm add react react-dom @excalidraw/excalidraw
```

To try unreleased changes, use `@excalidraw/excalidraw@next`.

```tsx
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

export default function App() {
  return (
    <div style={{ height: "100vh" }}>
      <Excalidraw />
    </div>
  );
}
```

Excalidraw fills its parent, so the parent needs a height. See [installation](https://plus.excalidraw.com/docs/sdk/excalidraw/installation) and [integration](https://plus.excalidraw.com/docs/sdk/excalidraw/integration) for Next.js and other setups.

## Excalidraw+

[Excalidraw+](https://plus.excalidraw.com) is the hosted workspace for teams, built on this editor. Using it also supports the open source project. On top of everything above, you get:

- ☁️ **Unlimited scenes, saved to the cloud**: organized in collections, with a dashboard to find them again.
- 👥 **Team workspaces**: access management, sharing with edit or view rights, read-only links and embeds.
- 💬 **Comments, voice hangouts and screensharing**: discuss a scene where you draw it.
- 🎞️ **Presentations**: turn frames into slides, present them live and export them to PDF or PPTX.
- ✨ **More AI**: 100 requests a day for text to diagram and wireframe to code, or bring your own key.
- 🤖 **MCP server and REST API**: let AI agents and scripts read and edit your scenes. See the [MCP](https://plus.excalidraw.com/docs/mcp) and [API](https://plus.excalidraw.com/docs/api) docs.
- 🔌 **Integrations**: bring your scenes into the tools your team already works in.
- 🏢 **Enterprise ready**: SSO (SAML or OIDC), admin controls for sharing and AI, and audit logs.
- 🔐 **Security**: two-factor authentication that admins can require of every member, encryption at rest and in transit, daily backups and SOC 2 Type 2. See [security and compliance](https://plus.excalidraw.com/security-and-compliance).

**[Try Excalidraw+ free for 14 days](https://plus.excalidraw.com)** · [Pricing](https://plus.excalidraw.com/pricing)

## Excalidraw CLI

The [Excalidraw CLI](https://github.com/excalidraw/cli) brings Excalidraw to your terminal, scripts and AI agents. It renders drawings and converts Mermaid diagrams on your computer, free and without an account:

```bash
npx @excalidraw/cli render drawing.excalidraw --out drawing.png
npx @excalidraw/cli mermaid flow.mmd --out flow.excalidraw
```

Log in to Excalidraw+ and it manages your workspace too: scenes, collections, share links and presentations. `excalidraw mcp` gives AI agents the Excalidraw+ drawing tools through the same login. See the [CLI docs](https://plus.excalidraw.com/docs/cli).

## Documentation

📚 **[plus.excalidraw.com/docs/sdk](https://plus.excalidraw.com/docs/sdk)**

- [Installation](https://plus.excalidraw.com/docs/sdk/excalidraw/installation) and [integration](https://plus.excalidraw.com/docs/sdk/excalidraw/integration)
- [API: props, methods and utilities](https://plus.excalidraw.com/docs/sdk/excalidraw/api)
- [Customizing styles](https://plus.excalidraw.com/docs/sdk/excalidraw/customizing-styles)
- [FAQ](https://plus.excalidraw.com/docs/sdk/excalidraw/faq)
- [Self-hosting the open source editor](https://plus.excalidraw.com/docs/self-hosting/excalidraw-open-source-selfhosting)
- [Development](https://plus.excalidraw.com/docs/sdk/development) and [the codebase](https://plus.excalidraw.com/docs/sdk/codebase/json-schema)

## Contributing

- Missing something or found a bug? [Report here](https://github.com/excalidraw/excalidraw/issues).
- Want to contribute? Check out our [contribution guide](https://plus.excalidraw.com/docs/sdk/contributing) or let us know on [Discord](https://discord.gg/UexuTaE).
- Want to help with translations? See the [translation guide](https://plus.excalidraw.com/docs/sdk/contributing#translating).

## Integrations

- [npm package](https://www.npmjs.com/package/@excalidraw/excalidraw)
- [Excalidraw CLI](https://github.com/excalidraw/cli)
- [Mermaid to Excalidraw](https://github.com/excalidraw/mermaid-to-excalidraw)
- [Excalidraw MCP](https://github.com/excalidraw/excalidraw-mcp)
- [VScode extension](https://marketplace.visualstudio.com/items?itemName=pomdtr.excalidraw-editor)

## Who's integrating Excalidraw

[Google Cloud](https://googlecloudcheatsheet.withgoogle.com/architecture) • [Meta](https://meta.com/) • [CodeSandbox](https://codesandbox.io/) • [Obsidian Excalidraw](https://github.com/zsviczian/obsidian-excalidraw-plugin) • [Replit](https://replit.com/) • [Slite](https://slite.com/) • [Notion](https://notion.so/) • [HackerRank](https://www.hackerrank.com/) • and many others

## Sponsors & support

If you like the project, you can become a sponsor at [Open Collective](https://opencollective.com/excalidraw) or use [Excalidraw+](https://plus.excalidraw.com/).

## Thank you for supporting Excalidraw

[<img src="https://opencollective.com/excalidraw/tiers/sponsors/0/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/0/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/1/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/1/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/2/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/2/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/3/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/3/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/4/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/4/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/5/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/5/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/6/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/6/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/7/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/7/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/8/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/8/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/9/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/9/website) [<img src="https://opencollective.com/excalidraw/tiers/sponsors/10/avatar.svg?avatarHeight=120"/>](https://opencollective.com/excalidraw/tiers/sponsors/10/website)

<a href="https://opencollective.com/excalidraw#category-CONTRIBUTE" target="_blank"><img src="https://opencollective.com/excalidraw/tiers/backers.svg?avatarHeight=32"/></a>

Last but not least, we're thankful to these companies for offering their services for free:

[![Vercel](./.github/assets/vercel.svg)](https://vercel.com) [![Sentry](./.github/assets/sentry.svg)](https://sentry.io) [![Crowdin](./.github/assets/crowdin.svg)](https://crowdin.com)
