# Folga+ — servidor

Servidor da app **Folga+**, um simulador salarial para pilotos (não oficial). O servidor:

- guarda as **regras remuneratórias em versões**, cada uma com datas de vigência: percentagens da 13.ª-B, limites anuais, per diems e plafonds de BlockPay/DutyPay;
- tem um **painel de administração** (`/admin`) para editar e publicar novas versões e anúncios, sem tocar no código;
- serve a **app web instalável** na raiz (`/`). No iPhone: Partilhar → "Adicionar ao ecrã principal";
- tem uma **leitura de recibos por foto/PDF** (`/api/v1/payslip/read`), opcional. Só fica ativa com uma chave da API da Anthropic.

Os dados pessoais dos pilotos (perfil, convites, recibos) **ficam no telemóvel** e não passam pelo servidor. A única exceção é a imagem do recibo enviada para leitura, que é lida e descartada.

```
app/
  main.py              arranque, sessão do admin, cabeçalhos de segurança
  models.py            tabelas: rule_sets, announcements, audit_log
  schemas.py           formato e validação das regras
  default_rules.py     regras iniciais (ROV 30 OCT 23)
  routers/public.py    API lida pela app
  routers/admin.py     painel /admin
  routers/payslip.py   leitura de recibos (opcional)
  templates/           páginas do painel
  static/app/          a app servida pelo servidor (gerada — não editar à mão)
frontend/
  src/                 código-fonte da app (editar aqui)
  public/              ícones, manifest e service worker
  build.py             gera a app (Cloudflare Pages, servidor e claude.ai)
  tests/               testes do motor de cálculo
alembic/               migrações da base de dados
tests/                 testes do servidor
```

---

## 1. Pôr online gratuitamente (Neon + Render + Cloudflare Pages)

Fica tudo a custo 0 €, sem cartão de crédito:

| Peça | Serviço | O que faz |
|---|---|---|
| Base de dados | **Neon** (plano Free, sem prazo) | guarda as versões das regras, os anúncios e o histórico |
| Servidor | **Render** (plano Free) | API das regras + painel `/admin`. Adormece após 15 min sem uso e acorda em cerca de 1 min |
| App | **Cloudflare Pages** (grátis) | a app que os pilotos abrem. Nunca adormece |

Enquanto o servidor acorda, a app funciona com a última cópia das regras guardada no telemóvel e atualiza-as quando ele responder. Só sentes a espera ao abrir o painel admin depois de algum tempo parado.

### Passo 1 — Base de dados no Neon
1. Entra em **neon.com** com a conta do GitHub e cria um projeto `folgaplus`. Escolhe a região **Europe (Frankfurt)**.
2. Em **Connect**, copia a *connection string*. Começa por `postgresql://…` e termina em `?sslmode=require…`. Guarda-a para o passo 2.

### Passo 2 — Servidor no Render
1. Entra em **render.com** com a conta do GitHub.
2. Carrega em **New → Blueprint** e escolhe o repositório **AnnadSG/FolgaPlus**. O Render lê o ficheiro `render.yaml`.
3. O Render pede as variáveis:

   | Variável | Valor |
   |---|---|
   | `DATABASE_URL` | a connection string do Neon (passo 1) |
   | `ADMIN_PASSWORD` | uma password longa só tua |
   | `ALLOWED_ORIGINS` | deixa vazio por agora (passo 4) |
   | `APP_URL` | deixa vazio por agora (passo 4) |
   | `ANTHROPIC_API_KEY` | vazio (opcional; ver secção 4) |

   O `SECRET_KEY` é gerado automaticamente.
4. Carrega em **Apply**. O primeiro deploy demora alguns minutos.
5. No fim, ficas com um endereço como `https://folgaplus.onrender.com`. Abre `…/admin`, entra com a password e confirma que aparece "Regras em vigor hoje".

### Passo 3 — App no Cloudflare Pages
1. Entra em **dash.cloudflare.com** (conta grátis) e vai a **Workers & Pages → Create → Pages → Connect to Git**. Escolhe **AnnadSG/FolgaPlus**.
2. Configuração do build:
   - *Framework preset*: **None**
   - *Build command*: `python frontend/build.py`
   - *Build output directory*: `frontend/dist-web`
   - *Environment variables*: `FOLGA_API_URL` = o endereço do Render (ex.: `https://folgaplus.onrender.com`)
3. Carrega em **Save and Deploy**. Ficas com um endereço como `https://folgaplus.pages.dev`. Esse é o link da app para os pilotos.

### Passo 4 — Ligar as duas partes
No Render, abre o serviço `folgaplus`, vai a **Environment**, preenche as duas variáveis abaixo e guarda (o Render volta a arrancar):
- `ALLOWED_ORIGINS` = `https://folgaplus.pages.dev`
- `APP_URL` = `https://folgaplus.pages.dev`

Para testar, abre a app, vai a Perfil → Fontes. Deve aparecer "Regras em uso: … · Atualizadas pelo servidor".

**Domínio próprio (opcional):** se comprares um domínio (cerca de 10 €/ano), liga-o no Cloudflare Pages em *Custom domains* e acrescenta-o também a `ALLOWED_ORIGINS`.

## 2. Atualizar as regras (sem programar)

Quando sair um novo AE, uma revisão de tabelas ou uma correção:

1. Abre `/admin`, depois a versão em vigor, e carrega em **Duplicar**.
2. Na cópia (rascunho), muda os valores, o nome, a data **"Em vigor desde"** e a fonte (documento e cláusulas). Carrega em **Guardar rascunho**.
3. Confere a caixa **"Diferenças"**, que mostra exatamente o que muda.
4. Carrega em **Publicar**. As apps passam a usar a nova versão para simulações a partir dessa data. As simulações anteriores continuam a usar a versão antiga.
5. Se quiseres avisar os pilotos, cria um **Anúncio** no painel. Aparece no topo da app.

As versões publicadas não se editam; para corrigir uma, duplica-a. Tudo fica registado no **Histórico de alterações**.

## 3. Atualizar a app (código)

1. Edita os ficheiros em `frontend/src/` (`ui.html`, `engine.js`, `verify.js`, `recibo.js`).
2. Gera a app com `python frontend/build.py`. O Cloudflare Pages faz isto sozinho a cada envio, mas o servidor usa a cópia em `app/static/app`, por isso faz commit também dessa pasta.
3. Corre os testes:
   ```
   python -m pytest -q
   node frontend/tests/engine.test.js
   ```
4. Faz *commit* e *push* para o GitHub. O Render (servidor) e o Cloudflare Pages (app) fazem o deploy sozinhos, e o GitHub Actions corre os testes em cada envio.

Se mudares as tabelas da base de dados (`app/models.py`), cria uma migração:
```
alembic revision --autogenerate -m "descrição"
```
O Render aplica-a no próximo deploy (`alembic upgrade head`).

## 4. Leitura de recibos no servidor (opcional)

1. Cria uma conta em console.anthropic.com, adiciona créditos e gera uma *API key*.
2. No Render, adiciona `ANTHROPIC_API_KEY` em *Environment*.
3. O painel passa a mostrar "Leitura de recibos no servidor: ativa".

Cada leitura custa poucos cêntimos. O limite por IP define-se em `PAYSLIP_READS_PER_HOUR` (10 por hora por omissão).

Sem a chave, a app continua a conferir recibos introduzidos à mão. Na versão do claude.ai, a leitura usa o Claude da conta de quem a abre.

## 5. Correr no teu computador (Windows)

```bat
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
copy .env.example .env
set ADMIN_PASSWORD=teste
uvicorn app.main:app --reload
```
Abre http://127.0.0.1:8000 para a app e http://127.0.0.1:8000/admin para o painel. A documentação da API fica em `/api/docs`.

## 6. Segurança e manutenção

- O painel tem password única, sessão assinada com cookie `Secure`/`SameSite=Strict`, proteção CSRF e limite de tentativas de login.
- **Cópias de segurança:** o Neon guarda o histórico da base de dados e permite repor um momento anterior (*Restore*). Antes de grandes mudanças, podes criar um *branch* da base de dados.
- **Antes de divulgar a app:** não uses o nome ou o logótipo da TAP, mantém o aviso "não oficial" e acrescenta uma política de privacidade. Valida as regras com recibos de vários colegas e, se possível, com o SPAC.

## API pública

| Método | Caminho | Devolve |
|---|---|---|
| GET | `/api/v1/rules` | todas as versões publicadas (a app escolhe a versão pela data) |
| GET | `/api/v1/rules/at?day=AAAA-MM-DD` | a versão em vigor numa data |
| GET | `/api/v1/announcements` | anúncios ativos |
| GET | `/api/v1/status` | se a leitura de recibos está ativa |
| POST | `/api/v1/payslip/read` | linhas de um recibo (multipart `files`, até 3 ficheiros) |

## Alternativa paga (sem esperas)

Se a app crescer e quiseres o painel sempre acordado:
- Render: muda o serviço para o plano **Starter**.
- Railway: usa o `Dockerfile` tal como está.

O código não muda; só mudam as variáveis de ambiente.
