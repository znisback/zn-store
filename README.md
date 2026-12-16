# ZN Store — versão GitHub + Cloudflare Pages + D1

Esta pasta contém a ZN Store adaptada para ficar em um repositório GitHub e ser publicada automaticamente pelo Cloudflare Pages. O frontend continua com o layout original; as rotas de API agora são executadas por Cloudflare Pages Functions, e os dados ficam em um banco D1.

## Importante: GitHub Pages não executa o backend

O GitHub Pages hospeda arquivos estáticos. Ele não executa `server.js`, Express ou SQLite. Por isso, esta versão usa o GitHub como repositório de código e o Cloudflare Pages para hospedar o site e executar as funções de API. Cada push na branch de produção do GitHub dispara um novo deploy no Cloudflare.

Não envie o antigo `server.js` para um repositório público: ele continha chaves Pix e uma senha administrativa escritas diretamente no código. Este pacote não inclui esse arquivo nem a senha antiga.

## Estrutura

- `index.html`, `app.js`, `styles.css`: loja e área do cliente.
- `admin.html`, `admin.js`, `admin.css`: painel administrativo.
- `functions/_middleware.js`: API de cadastro, login, pedidos, histórico, alternância Pix e aprovação administrativa.
- `schema.sql`: tabelas do banco D1.
- `_routes.json`: faz as Functions executarem somente em `/api/*`.
- `_redirects`: disponibiliza o painel em `/admin`.
- `assets/zn-store-background.jpeg`: imagem de fundo do projeto.

## 1. Enviar o projeto ao GitHub

1. Crie um repositório chamado `zn-store` no GitHub.
2. Envie **o conteúdo desta pasta** para a raiz do repositório. Não envie o ZIP como um arquivo único: o Cloudflare precisa encontrar `index.html` e a pasta `functions/` na raiz.
3. Use uma branch chamada `main`.

## 2. Criar o projeto no Cloudflare Pages

1. Entre em https://dash.cloudflare.com/ e abra **Workers & Pages**.
2. Crie um projeto Pages usando **Connect to Git** e autorize o acesso ao repositório `zn-store`.
3. Selecione a branch `main`.
4. Escolha **None** como framework. Deixe o comando de build vazio e informe `.` como diretório de saída.
5. Faça o primeiro deploy.

A pasta `functions/` precisa permanecer na raiz do projeto, ao lado de `index.html`.

## 3. Criar e conectar o banco D1

1. Em Cloudflare, abra **Storage & databases → D1 SQL Database** e crie um banco chamado `zn-store-db`.
2. Abra o Console SQL desse banco e execute todo o conteúdo de `schema.sql`.
3. Volte ao projeto Pages: **Settings → Bindings → Add → D1 database**.
4. Defina o nome da variável exatamente como `DB` e selecione `zn-store-db`.
5. Salve e faça um novo deploy.

Sem esse binding, o site poderá abrir, mas cadastro, login, compras e administração retornarão erro de banco não conectado.

## 4. Configurar os Secrets e variáveis

No projeto Pages, vá a **Settings → Variables and Secrets** e adicione os itens abaixo no ambiente **Production**. Marque como Secret os valores privados.

| Nome | Valor |
|---|---|
| `PIX_KEY_1` | Primeira chave Pix aleatória fornecida pelo titular da conta |
| `PIX_KEY_2` | Segunda chave Pix aleatória fornecida pelo titular da conta |
| `PIX_RECEIVER_NAME` | `ROBERTO FRANÇA DE JESUS` |
| `ADMIN_EMAIL` | `znstore@dev.com` |
| `ADMIN_PASSWORD` | Uma senha nova, forte, com pelo menos 14 caracteres |
| `PROXY_IOS_DELIVERY_URL` | Link de entrega do Proxy iOS (pode ficar vazio até cadastrar) |
| `PROXY_IOS_TUTORIAL_URL` | Link do tutorial iOS (pode ficar vazio até cadastrar) |
| `PROXY_ANDROID_DELIVERY_URL` | Link de entrega do Proxy Android (pode ficar vazio até cadastrar) |
| `PROXY_ANDROID_TUTORIAL_URL` | Link do tutorial Android (pode ficar vazio até cadastrar) |

Não use a senha antiga `devz`. Ela é fraca e não é incluída nesta versão. O segredo administrativo deve ser configurado e guardado por um adulto responsável. Nunca coloque esses valores em `app.js`, `admin.js`, HTML, ou em arquivos públicos do GitHub.

Depois de salvar as variáveis, faça um novo deploy para que elas sejam aplicadas.

## 5. Endereços

- Loja: `https://SEU-PROJETO.pages.dev/`
- Administração: `https://SEU-PROJETO.pages.dev/admin`

Use o e-mail administrativo configurado em `ADMIN_EMAIL` e a senha forte definida em `ADMIN_PASSWORD`.

## Como o pagamento funciona

O site alterna as duas chaves Pix em cada nova compra. O nome exibido ao cliente é `ROBERTO FRANÇA DE JESUS`, e o checkout explica que a confirmação pode levar até cinco minutos.

Esta versão **não consulta o banco automaticamente**. O administrador precisa confirmar o crédito no aplicativo/extrato bancário e só então aprovar o ID no painel. A aprovação muda o pedido para `paid`, e os links cadastrados nos Secrets aparecem na área do cliente.

As chaves Pix e a conta que recebe valores devem ser configuradas e administradas pelo titular da conta com acompanhamento de um adulto responsável.

## Testes antes de divulgar

1. Abra a loja e confirme que os produtos e preços aparecem.
2. Cadastre uma conta de teste e saia/entre novamente.
3. Faça um pedido de teste e confira a alternância das chaves.
4. Abra `/admin`, entre com as credenciais configuradas e veja se o pedido aparece.
5. Não aprove pedidos fictícios como se fossem pagamentos reais. Teste aprovação apenas em um ambiente de teste, ou depois de confirmar um crédito real.
6. Cadastre os links de entrega nos Secrets e confirme que aparecem somente depois da aprovação.

O código foi adaptado para Pages Functions e D1. Antes de usar com clientes, faça os testes de implantação acima e confirme os limites e a disponibilidade do plano escolhido.
