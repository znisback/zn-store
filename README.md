# zn store

Loja digital em Node.js + Express + SQLite, com contas de clientes, catálogo de produtos, checkout por chave Pix e aprovação manual no painel administrativo.

## Funcionalidades implementadas

- Identidade visual roxa da **zn store** e imagem de fundo original.
- Catálogo: Proxy iOS (R$ 50,90), Proxy Android (R$ 40,90) e categoria Mods (vazia por enquanto).
- Cadastro com nome completo obrigatório (nome que aparece na conta bancária usada no Pix), e-mail e senha.
- Login e logout de clientes com sessão em cookie HttpOnly.
- Senhas de clientes derivadas com `scrypt`; o banco nunca armazena a senha em texto puro.
- Cada pedido fica vinculado à conta autenticada. O cliente vê somente suas próprias compras e entregas.
- ID de compra aleatório entre **157 e 998**. O número é exclusivo entre pedidos pendentes; depois de aprovado pode voltar a ser sorteado em um pedido futuro.
- Duas chaves Pix configuradas no servidor e alternadas em sequência entre pedidos novos. A alternância é registrada no SQLite e continua mesmo após reiniciar o servidor.
- Checkout exibe chave selecionada, valor exato, nome do recebedor **ROBERTO FRANÇA DE JESUS** e ID acompanhado do nome do cliente.
- A mensagem do checkout informa que a visualização do crédito no banco pode levar até 5 minutos e esclarece que a confirmação da loja depende da aprovação administrativa.
- Área do cliente com histórico, status e links de entrega/tutorial para pedidos aprovados.
- Painel administrativo em `/admin`, com histórico, dados do pagador, produto, valor, status e aprovação pelo ID.
- Pedidos e contas persistidos no banco SQLite.
- Migração automática para preservar bancos de dados das versões anteriores.

## Como funciona o Pix

Esta versão não usa API Pix e **não consulta o extrato bancário**. A chave Pix permite que o cliente transfira o valor, mas, sem integração autorizada do banco, o site não consegue detectar por conta própria que o dinheiro entrou. O administrador deve conferir o crédito no aplicativo/extrato do banco e aprovar o ID no painel. Não aprove com base apenas em comprovante ou captura de tela.

A informação de nome do titular é usada para ajudar na conferência, mas não comprova pagamento. Confirme sempre recebedor, valor e crédito efetivo no extrato.

## Acesso administrativo inicial

- Endereço: `/admin`
- E-mail: `znstore@dev.com`
- Senha inicial solicitada: `devz` (configure esse valor em `ADMIN_PASSWORD` no ambiente privado para acessar pela primeira vez).

**Antes de publicar a loja**, um responsável adulto deve trocar `devz` por uma senha forte nas variáveis privadas da hospedagem. Nunca deixe a senha inicial em produção.

## Instalação local

Requer Node.js 20 ou superior.

```bash
cp .env.example .env
# Defina ADMIN_PASSWORD=devz no .env para o primeiro acesso local.
npm install
npm start
```

Abra `http://localhost:3000` e o painel em `http://localhost:3000/admin`.

Copie `.env.example` para `.env` e configure a senha administrativa localmente. As chaves Pix já aparecem na configuração de exemplo, mas o arquivo `.env` com a senha não é distribuído no ZIP. Não envie `.env` ao GitHub nem compartilhe publicamente. Na hospedagem, cadastre os valores em Secrets/Environment Variables.

## Variáveis de ambiente

- `PIX_KEY_1` e `PIX_KEY_2`: as duas chaves Pix do recebedor. A loja alterna entre elas.
- `PIX_RECEIVER_NAME`: nome exibido no checkout.
- `ADMIN_EMAIL` e `ADMIN_PASSWORD`: credenciais administrativas.
- `PROXY_IOS_DELIVERY_URL` / `PROXY_IOS_TUTORIAL_URL`: links de entrega do Proxy iOS.
- `PROXY_ANDROID_DELIVERY_URL` / `PROXY_ANDROID_TUTORIAL_URL`: links de entrega do Proxy Android.
- `PORT`: porta HTTP da aplicação.

Os links de produto estão vazios até que o proprietário configure os endereços corretos. A aprovação do pedido funciona, mas o cliente verá um aviso até que o link correspondente seja cadastrado.

## Teste

```bash
npm install
npm start
```

Teste recomendado: criar uma conta, sair e entrar novamente, criar dois pedidos de teste e conferir que o primeiro usa a chave 1 e o segundo a chave 2. A seguir, entre em `/admin`, confira os pedidos e aprove um ID de teste. Verifique se o status muda para aprovado e aparece na área do cliente.

## Hospedagem

GitHub Pages sozinho não executa este backend Node.js nem mantém o banco SQLite. Use hospedagem compatível com Node.js e armazenamento persistente. Configure as variáveis privadas no painel da hospedagem. A conta recebedora, o cadastro financeiro e a ativação de recebimentos reais devem ser administrados por um responsável adulto.
