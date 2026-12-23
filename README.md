# G Confeitaria

Aplicação de gestão com frontend Vue 3/Vite e API Express conectada ao PostgreSQL.

As senhas são armazenadas como hashes scrypt. O backend usa sessões persistidas no PostgreSQL; em produção, frontend e API devem compartilhar a mesma origem HTTPS. A publicação e a migração de dados ainda precisam ser realizadas e verificadas no ambiente escolhido.

Os comandos `db:init` e `user:create` foram preservados para a versão antiga e seus arquivos estão em `legacy/`. Eles esperam `password_hash` e não são compatíveis com o banco atual, que possui `password`: não os execute no banco atual. Para preparar um banco novo e vazio, use `db:prepare-empty`.


## Organização do projeto

- `src/views/`, `src/components/` e `src/composables/`: telas e componentes Vue.
- `src/router/`: rotas e verificações de acesso no frontend.
- `src/services/`: serviços e utilitários do frontend; `src/shared/`: validações e cálculos compartilhados com a API.
- `src/server/` e `api/`: API Express e adaptador da Vercel.
- `db/`: esquema para banco vazio e migrações para bancos existentes; `scripts/`: operações atuais do banco.
- `tests/`: testes; `legacy/`: scripts e esquema antigos, preservados para referência.

## Migrações de bancos existentes

O esquema em `db/empty-database.sql` é exclusivo para preparar um banco novo e vazio; não o aplique sobre um banco existente. As migrações abaixo não são executadas automaticamente. Antes de qualquer aplicação, verifique a estrutura e o histórico do banco, faça um backup privado verificável e teste em uma cópia. `IF NOT EXISTS` não valida a estrutura de uma coluna ou tabela que já exista.

| Ordem | Migração | Pré-requisito e finalidade |
| --- | --- | --- |
| 1 | [`brands.sql`](db/migrations/brands.sql) | Cria `brands`; somente quando a tabela não existir. Falha se ela já existir. |
| 2 | [`ingredients.sql`](db/migrations/ingredients.sql) | Requer `brands` e `gconfeitaria_migrations`; cria ingredientes e unidades e registra `ingredients-brands-v1`. |
| 3 | [`ingredient-cost-price.sql`](db/migrations/ingredient-cost-price.sql) | Requer `ingredients`; adiciona preço de custo. |
| 4 | [`ingredient-conversion-factor.sql`](db/migrations/ingredient-conversion-factor.sql) | Requer `ingredients`; adiciona quantidade do pacote. |
| 5 | [`ingredient-recipe-unit.sql`](db/migrations/ingredient-recipe-unit.sql) | Requer `ingredients` e `measurement_unit`; adiciona unidade da receita. |
| 6 | [`product-ingredients.sql`](db/migrations/product-ingredients.sql) | Requer `products`, `ingredients` e o preço de custo dos ingredientes; cria a composição. |
| 7 | [`product-markup.sql`](db/migrations/product-markup.sql) | Requer `products`; adiciona markup com padrão zero. O preço de venda retornado pela nova API passa a ser calculado a partir do custo. |
| 8 | [`remove-unmeasured-units.sql`](db/migrations/remove-unmeasured-units.sql) | Requer as migrações de ingredientes e composição anteriores. Remove vínculos de receitas e exclui logicamente ingredientes e unidades afetados; revise os impactos e obtenha autorização específica antes de aplicar. |
| 9 | [`catalog-names.sql`](db/migrations/catalog-names.sql) | Exige categorias, marcas e menus existentes; cria índices únicos por nome exato entre registros não excluídos. Falha sem alterar dados se houver duplicatas ou se os índices já existirem. |

Para instalações anteriores às funcionalidades de consentimento, aplique também [`clients-marketing-consent.sql`](db/migrations/clients-marketing-consent.sql) e depois [`clients-marketing-consent-withdrawal.sql`](db/migrations/clients-marketing-consent-withdrawal.sql), com as tabelas `clients` e `users` existentes. Confirme quais mudanças já foram aplicadas; não repita scripts potencialmente destrutivos sem avaliação. Nenhum desses passos deve ser executado em produção sem autorização.

Antes de aplicar `catalog-names.sql`, confira os nomes duplicados não excluídos em cada catálogo, respeitando a comparação exata, e resolva-os manualmente após validação. A migração não altera nem exclui registros. Os índices reforçam a unicidade também contra escritas externas à API.

## Preparar publicação na Vercel com Neon

O projeto inclui uma Function para a API e regras para as rotas do frontend. A publicação precisa ser testada na Vercel após o deploy; executar os passos abaixo não copia dados do banco local.

1. Prepare **somente um banco Neon novo e vazio**. No terminal do projeto, execute:
 
   ```bash
   npm run db:prepare-empty
   ```

   Cole a URL de conexão completa do Neon no campo oculto. Confirme o banco e informe nome, usuário, e-mail e senha do primeiro administrador. A URL e a senha não são salvas pelo script; a senha é gravada no banco como hash scrypt. O comando recusa um esquema `public` não vazio, executa a criação em transação e não migra clientes, produtos ou outros dados locais. Ele cria as opções de tipos de usuário, sexo e orientação já usadas no banco local. Não envie a URL ou a senha para o chat, GitHub ou capturas de tela.

2. Em **Vercel → projeto → Settings → Environment Variables**, configure para **Production**:

   | Nome | Valor |
   | --- | --- |
   | `DATABASE_URL` | URL completa do banco Neon, incluindo a senha; use a conexão com pooling. |
   | `SESSION_SECRET` | Chave aleatória privada com pelo menos 32 caracteres, gerada com `node -p "require('node:crypto').randomBytes(48).toString('base64url')"` no seu computador. |
   | `FRONTEND_ORIGINS` | `https://gconfeitaria.vercel.app` |
   | `TRUST_PROXY` | `true` |
   | `NODEJS_HELPERS` | `0` |

   Mantenha `VITE_API_BASE_URL` vazia ou ausente para usar a mesma origem e não configure segredos em variáveis `VITE_`. A função exige `NODE_ENV=production` e valida TLS, origem, sessões e a migração de senhas; `NODEJS_HELPERS=0` preserva o processamento de JSON pelo Express. Defina essas variáveis como sensíveis quando essa opção estiver disponível.

3. Faça commit e push das alterações e aguarde o deploy de produção no GitHub/Vercel. Alterações nas variáveis exigem novo deploy. Confira `https://gconfeitaria.vercel.app/api/health` e, depois, entre com o administrador criado. Não compartilhe as credenciais.

As sessões e o limite de tentativas de login ficam no PostgreSQL, compartilhados pelas instâncias da Function. Sessões expiradas e registros antigos do limite são removidos durante tentativas de login. Os planos gratuitos têm limites e podem mudar; consulte as condições vigentes da Vercel e do Neon, inclusive para uso comercial, antes de armazenar dados reais.

## Adicionar à tela inicial

Em navegadores compatíveis no Android, a aplicação pode oferecer **Adicionar à tela inicial** quando o navegador permitir a instalação. No iPhone, use o menu **Compartilhar → Adicionar à Tela de Início**. A disponibilidade e o momento da oferta dependem do navegador; também é possível procurar a opção no menu dele. A aplicação requer conexão com a internet e não armazena dados para uso offline.

## Executar localmente

Requisitos: Node.js 22, npm e PostgreSQL em execução.

1. Copie `.env.example` para `.env` se ainda não existir. Gere uma chave com `node -p "require('node:crypto').randomBytes(48).toString('base64url')"` e coloque o resultado em `SESSION_SECRET`. Nunca envie esses valores ao Git.
2. Instale as dependências:

   ```bash
   npm ci
   ```

3. Configure e valide a senha local do usuário PostgreSQL sem digitá-la no código ou no chat:

   ```bash
   npm run db:password
   ```

   O comando solicita a senha sem exibi-la e só a grava no `.env` depois de testar a conexão.

4. Com as tabelas existentes, faça antes um backup privado e verificável do banco. Se ele contiver senhas em texto puro, execute `npm run db:migrate-passwords`: a migração é transacional, preserva as senhas de login e ignora hashes scrypt já existentes. Ela pode ser repetida após inserir novas senhas em texto puro; formatos de hash não suportados impedem a migração. Nunca publique o backup, que pode conter senhas antigas e dados pessoais. O servidor só inicia quando a migração está marcada e todas as senhas estão no formato esperado.

5. Inicie o backend e o frontend:

   ```bash
   npm run dev:full
   ```

   Acesse `http://127.0.0.1:5173`. O endpoint `GET /api/health` verifica a conexão com o banco. O backend fica em `http://127.0.0.1:3001`.

6. Entre com o `username` e a senha original de um usuário ativo e não excluído da tabela `users`. O login diferencia maiúsculas de minúsculas na senha, mas não no usuário. Com a senha correta, uma conta inativa recebe um aviso específico.

No dashboard, abra o menu lateral para acessar **Usuários**. A listagem inclui usuários ativos e inativos, com 15 por página e colunas redimensionáveis. Após um cadastro ou edição bem-sucedidos, a aplicação retorna à listagem com uma mensagem de confirmação exibida por 3 segundos. Nos formulários de cadastro e edição, selecione um tipo não excluído de `user_types`; se o tipo atual de um usuário tiver sido excluído, escolha outro para concluir a edição. O usuário pode alterar a própria senha, mas os demais dados da própria conta ficam apenas para visualização e não podem ser editados ou excluídos. Um administrador pode informar uma nova senha opcional ao editar qualquer outro usuário; se preenchida, a confirmação deve ser exatamente igual à senha. Usuários novos são ativos por padrão. Um usuário desativado não consegue entrar, e sua sessão deixa de ser válida.

O menu **Produtos** contém as opções Cadastro, Categorias e Menus. Usuários autenticados podem listar, cadastrar, editar e excluir logicamente esses registros; novos registros são ativos por padrão. Em categorias e menus, o nome é obrigatório (até 100 caracteres em categorias e 150 em menus); a descrição é opcional, limitada a 150 caracteres em menus. O campo de descrição pode ser redimensionado verticalmente. Os formulários avisam sobre alterações não salvas.

Categorias, marcas e menus não podem ter nomes exatamente iguais entre registros não excluídos; maiúsculas e minúsculas são distintas, e nomes excluídos podem ser reutilizados. Não é possível excluir um catálogo enquanto houver produtos ou ingredientes não excluídos vinculados. Ao editar produtos e ingredientes, reative manualmente os itens inativos vinculados ou substitua-os/remova-os antes de salvar.

A API `/api/menus` oferece GET (lista e item), POST, PUT e DELETE para usuários autenticados. POST aceita `name`, `description` e `is_active` (opcional, padrão `true`); PUT exige `name` e `is_active` e aceita `description`. IDs são strings e DELETE retorna `204`. Os registros usam a tabela `menus` e a coluna de status `is_active`.

A API `/api/categories` oferece as mesmas operações e regras de autenticação, usando a tabela `categories` e retornando `category` ou `categories`. O status usa a coluna `is_active`; o nome aceita até 100 caracteres e a descrição é armazenada como texto. O limite geral do corpo JSON da API é de 10 KB.

O submenu **Produtos → Marcas** permite listar, cadastrar, editar e excluir marcas logicamente, com confirmação e aviso de alterações não salvas. A API `/api/brands` disponibiliza GET (lista e item), POST, PUT e DELETE para usuários autenticados, retornando `brands` ou `brand`; o nome é obrigatório e aceita até 100 caracteres, a descrição é opcional e o status padrão é ativo. Em bancos existentes que ainda não tenham a tabela `brands`, faça um backup e aplique [`db/migrations/brands.sql`](db/migrations/brands.sql) ao banco correto antes da publicação. O script falha se a tabela já existir, sem alterá-la; nesse caso, verifique sua estrutura. O esquema para bancos novos já inclui a tabela.

O submenu **Produtos → Ingredientes** permite cadastrar, editar e excluir logicamente ingredientes. A listagem apresenta o preço de custo quando informado. A API autenticada `/api/ingredients` oferece GET (lista e item), POST, PUT e DELETE. POST e PUT exigem `name`, `is_active`, `measurement_unit_id` e `brand_ids` (lista de zero a dez IDs distintos); `description` e `cost_price` são opcionais. Quando informado, `cost_price` é um texto decimal de `0,01` a `99999999,99`, com até duas casas decimais; a interface usa máscara de centavos. Na edição, omitir `cost_price` preserva o valor, e enviar `null` o remove. Os IDs são textos. A API autenticada `/api/measurement-units` lista as unidades disponíveis. Marcas e unidades excluídas devem ser substituídas ou removidas antes de salvar a edição.

Em bancos existentes, após a migração de ingredientes, faça backup e aplique [`db/migrations/ingredient-cost-price.sql`](db/migrations/ingredient-cost-price.sql) antes de publicar a nova versão. A coluna é opcional e ingredientes antigos permanecem sem preço. Não aplique em produção sem autorização.

As APIs de ingredientes também retornam `conversion_factor` como texto ou `null` e `recipe_measurement_unit_id` como ID ou `null`. Ambos são opcionais no cadastro do ingrediente, mas necessários para usá-lo em receitas. O fator é positivo, de `0,001` a `999999999,999`, com até três casas decimais: envie como texto (vírgula ou ponto) ou número JSON. No PUT, a omissão preserva o valor e `null` o remove, salvo quando o ingrediente está vinculado a uma receita. A unidade da receita deve existir em `measurement_unit` e pode ser diferente da unidade do pacote. Fatores antigos fora desse intervalo ou com mais de três casas tornam o cálculo incompleto até serem corrigidos. Para bancos existentes sem as colunas, faça backup e aplique [`db/migrations/ingredient-conversion-factor.sql`](db/migrations/ingredient-conversion-factor.sql) e [`db/migrations/ingredient-recipe-unit.sql`](db/migrations/ingredient-recipe-unit.sql) antes de publicar; não execute em produção sem autorização.

Unidades personalizadas podem ser inseridas diretamente na tabela `measurement_unit`, por exemplo `INSERT INTO measurement_unit (name) VALUES ('Medida personalizada');`. Não há tela de gerenciamento. A quantidade do pacote deve ser informada na unidade fixa da receita para cada ingrediente; a aplicação não converte unidades automaticamente. Para bancos existentes, [`db/migrations/remove-unmeasured-units.sql`](db/migrations/remove-unmeasured-units.sql) exclui logicamente as unidades selecionadas e os ingredientes que as utilizam, remove esses ingredientes de todas as receitas e limpa o custo armazenado quando a receita fica sem ingredientes. Produtos com ingredientes restantes passam a ter custo menor; revise as receitas depois. A exclusão dos vínculos é irreversível sem restauração do backup. O script não é aplicado automaticamente: antes de executá-lo, faça backup privado verificável, confira o banco e obtenha autorização para esse ambiente. O esquema de banco novo já exclui essas unidades da lista inicial.

Para bancos existentes, faça backup privado verificável e aplique [`db/migrations/ingredients.sql`](db/migrations/ingredients.sql) antes de publicar, após garantir que a tabela `brands` exista e tenha a estrutura esperada. A migração cria as tabelas necessárias se ausentes, copia os vínculos legados `ingredients.id_brand` para `ingredient_brands` sem apagá-los e adiciona as unidades usadas localmente, sem repetir nomes já disponíveis. A coluna legada permanece e é atualizada pela API com a primeira marca selecionada (ou nulo); a relação completa fica em `ingredient_brands`. Integrações antigas que alterem diretamente `id_brand` não sincronizam automaticamente a relação e precisam ser adaptadas. A migração é registrada para evitar recriar vínculos removidos em uma reaplicação. O esquema para bancos novos já inclui as tabelas e as unidades. Não execute a migração em produção sem autorização.

A API `/api/products` oferece GET (lista e item), POST, PUT e DELETE para usuários autenticados. `name`, `is_active`, `category_id` e um ou dois `menu_ids` distintos são obrigatórios; preços, código e descrição são opcionais. Preços informados diretamente à API são textos decimais positivos com até duas casas, limitados a `99999999,99`. Categorias e menus excluídos não podem ser selecionados.

O `markup` é uma porcentagem não negativa, sem teto de negócio, informada à API como texto com até duas casas decimais (limite técnico de 10.000 dígitos inteiros). Em POST, a omissão assume zero; em PUT, preserva o valor anterior. O preço de venda é calculado como custo × (1 + markup ÷ 100), arredondado para centavos, e aparece nas abas **Preço** e **Dados do produto** e na listagem. A API calcula o preço nas leituras, inclusive após alterações no custo dos ingredientes. Sem custo disponível, o preço de venda fica indisponível. O campo legado `products.sale_price` continua sendo aceito nas gravações por compatibilidade, mas não determina o preço retornado: integrações devem consultar a API. Produtos existentes passam a ter markup zero e seu preço de venda passa a ser igual ao custo disponível, não ao preço anteriormente armazenado.

Para bancos existentes, faça backup privado verificável e aplique [`db/migrations/product-markup.sql`](db/migrations/product-markup.sql) antes de publicar o código; não execute em produção sem autorização. O esquema para bancos novos já contém a coluna.

Na aba **Preço**, ingredientes ativos com preço, fator e unidade da receita podem ser adicionados com quantidade positiva de até três casas decimais na unidade da receita. O cálculo é preço do pacote × quantidade ÷ fator; cada ingrediente é arredondado para centavos antes da soma. Por exemplo, um pacote de R$ 10,00 com fator 1.000 e quantidade 100 custa R$ 1,00 na receita; um pacote de R$ 10,00 com fator 0,500 e quantidade 0,250 custa R$ 5,00. Os preços de venda e custo do formulário são somente leitura; novos produtos sem receita ficam sem preço, e produtos antigos sem receita preservam seus valores. A API recalcula nas leituras usando os preços e fatores atuais; `products.cost_price` não é atualizado e integrações devem consultar a API. Ao remover todos os ingredientes, o formulário limpa o custo da receita.

Exemplo de bolo: farinha de R$ 20,00 por pacote de 10 kg usa unidade na receita grama e fator 10000; 800 g custam R$ 1,60. Ovos de R$ 10,00 por dúzia usam unidade e fator 12; 3 ovos custam R$ 2,50. Leite de R$ 3,00 por litro usa mililitro e fator 1000; 600 ml custam R$ 1,80. O custo total é R$ 5,90. O fator é a quantidade total do pacote na unidade da receita, não apenas a conversão de uma unidade do pacote.

POST e PUT aceitam `ingredients` como lista de objetos `{ "ingredient_id": "1", "quantity": "0,500" }`, sem IDs repetidos. Omitir a lista ou um preço em PUT preserva o valor correspondente; uma lista vazia remove a composição e limpa seu custo, e `null` limpa um preço. Ingredientes vinculados a qualquer produto, inclusive excluído, não podem ser excluídos. Quando vinculados a produtos não excluídos, também não podem perder o preço ou o fator nem mudar de unidade já cadastrada; inativá-los exige `confirm_inactivation: true`. `GET /api/ingredients/:id/recipes` lista produtos não excluídos associados. Alterar preço ou fator atualiza os custos nas próximas consultas.

Receitas existentes passam a usar o novo cálculo com suas quantidades anteriores, sem convertê-las automaticamente. Se algum ingrediente não tiver preço, fator válido ou unidade da receita, o custo da receita é retornado como `null` com `cost_calculation_incomplete: true` e aparece como indisponível até corrigir os dados. Revise as quantidades e unidades existentes antes de utilizar os custos.

Para bancos existentes, faça backup privado verificável e aplique, nesta ordem, [`db/migrations/ingredients.sql`](db/migrations/ingredients.sql) se necessário, [`db/migrations/ingredient-cost-price.sql`](db/migrations/ingredient-cost-price.sql), [`db/migrations/ingredient-conversion-factor.sql`](db/migrations/ingredient-conversion-factor.sql), [`db/migrations/ingredient-recipe-unit.sql`](db/migrations/ingredient-recipe-unit.sql) e [`db/migrations/product-ingredients.sql`](db/migrations/product-ingredients.sql), antes de publicar a versão. As migrações não são aplicadas automaticamente e não devem ser executadas em produção sem autorização.

O cadastro permite uma foto opcional JPEG/JPG ou PNG de até 3 MiB. A imagem pode ser visualizada pela coluna **Imagem** da listagem, substituída ou removida na edição e é salva em `file_product`, com referência em `products.id_file`; fotos substituídas ou removidas são excluídas logicamente e continuam ocupando espaço no banco. POST e PUT aceitam `photo` como data URL base64 com tipo `image/jpeg` ou `image/png`: no PUT, omitir `photo` preserva a foto e enviar `null` a remove. As respostas de produto incluem `has_photo`, e `GET /api/products/:id/photo` retorna a imagem para usuários autenticados. O limite do corpo JSON de produtos é 4.400.000 bytes; as demais rotas mantêm o limite geral de 10 KB. Uma foto antiga maior que 4.400.000 bytes não pode ser exibida na Vercel: ela não é apagada, mas deve ser substituída por outra de até 3 MiB.

Somente usuários com tipo ativo `ADMIN` podem listar e gerenciar usuários e consultar os tipos. Os demais usuários autenticados não têm acesso à listagem nem a um atalho de conta no menu. O tipo e o status são verificados novamente pela API a cada solicitação.

Na edição de outro usuário, o administrador pode selecionar **Deletar usuário** e confirmar a exclusão. A exclusão é lógica, o usuário deixa de aparecer na listagem e uma mensagem de sucesso é exibida. Não é permitido excluir a própria conta.

Nos formulários de criação e edição, alterações não salvas geram uma confirmação antes de sair. Ao recarregar ou fechar a página, o aviso é fornecido pelo navegador e pode variar conforme o dispositivo.

## API local de usuários

Base: `http://127.0.0.1:3001`. Os endpoints não retornam a senha. IDs são strings para preservar inteiros grandes do PostgreSQL. Nas respostas de usuários, `role` é o nome do tipo e `role_id` é o ID armazenado em `users.user_type`; nos corpos de criação e edição, `role` recebe o ID do tipo.

Todos os endpoints de usuários e tipos exigem sessão autenticada. Apenas `ADMIN` pode listar, criar, editar ou excluir usuários e consultar tipos; outros usuários só podem consultar o próprio cadastro e alterar a própria senha. PUT, PATCH de status e DELETE não permitem alterar ou excluir a própria conta; administradores podem redefinir a senha de qualquer usuário, e os demais só podem alterar a própria. Sem sessão, retornam `401`; acessos não permitidos retornam `403`.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/user-types` | Lista os tipos não excluídos, com `id` e `name`. |
| POST | `/api/users` | Cria um usuário; `role` é obrigatório e `is_active` é opcional (padrão `true`). |
| GET | `/api/users` | Lista usuários não excluídos, inclusive inativos. |
| GET | `/api/users/:id` | Retorna um usuário não excluído. |
| PUT | `/api/users/:id` | Atualiza `email`, `role` e `is_active`; também aceita o cadastro completo anterior. Apenas um administrador pode incluir `password` e `confirm_password` para redefinir a senha de outro usuário. |
| PATCH | `/api/users/:id/status` | Atualiza somente `is_active`, com corpo `{ "is_active": true }` ou `{ "is_active": false }`. |
| PATCH | `/api/users/:id/password` | Altera somente a senha da própria conta ativa ou, para `ADMIN`, de qualquer usuário não excluído; exige `password` e `confirm_password` iguais e retorna `204`. A redefinição invalida as outras sessões do usuário, sem encerrar a sessão do administrador. |
| DELETE | `/api/users/:id` | Exclusão lógica: preenche `deleted_at` e desativa o usuário. |

O corpo de POST é JSON com `name`, `username`, `email`, `password`, `confirm_password`, `role` e, opcionalmente, `is_active`. Para editar sem alterar a senha, o PUT aceita os três campos obrigatórios `email`, `role` e `is_active`. Para um `ADMIN` redefinir a senha de outro usuário pelo PUT, inclua também `password` e `confirm_password`; os dois devem ser enviados juntos. `role` deve ser o ID de um tipo não excluído retornado por `GET /api/user-types`. Novas senhas devem ter de 12 a 255 caracteres e não podem conter somente espaços. As respostas de sucesso têm a forma `{ "user": { ... } }` ou `{ "users": [ ... ] }`; DELETE e PATCH de senha retornam `204` sem corpo. IDs inválidos retornam `400`, registros ausentes `404` e nome de usuário ou e-mail duplicado entre registros não excluídos `409`.

Exemplo de corpo para POST ou PUT:

```json
{
  "name": "Pessoa Teste",
  "username": "pessoa_teste",
  "email": "pessoa@example.test",
  "password": "senha-apenas-para-teste",
  "confirm_password": "senha-apenas-para-teste",
  "role": "2",
  "is_active": true
}
```

Substitua `"2"` pelo ID de um tipo disponível no seu banco.

O CRUD exige a estrutura da tabela já existente, incluindo os índices únicos de `username` e `email` para usuários não excluídos. O `legacy/db/schema.sql` antigo não corresponde a essa estrutura; não o utilize para recriar a tabela atual.

## API de clientes

O menu **Clientes** abre a listagem e o cadastro em duas etapas. Há suporte a múltiplos endereços, edição, exclusão lógica com confirmação e aviso de alterações não salvas. Os campos de CPF e telefone brasileiro recebem formatação durante a digitação; telefones existentes em outros formatos são preservados. Ao digitar um CEP completo, o navegador consulta o ViaCEP enviando somente o CEP na URL, sem credenciais da aplicação; cidade, estado, rua, bairro e complemento são preenchidos quando disponíveis e continuam editáveis. Número e ponto de referência devem ser informados manualmente. Em caso de erro, preencha os dados manualmente.

**Migrações pendentes:** revise [`db/migrations/clients-marketing-consent.sql`](db/migrations/clients-marketing-consent.sql) e [`db/migrations/clients-marketing-consent-withdrawal.sql`](db/migrations/clients-marketing-consent-withdrawal.sql), faça um backup privado e obtenha autorização antes de aplicá-las ao banco de destino. A primeira adiciona os campos de consentimento sem atribuir autorização aos clientes existentes; a segunda adiciona os campos para registrar retiradas. Aplique primeiro a migração de consentimento e depois a de retirada. Sem ambas, as rotas de clientes não funcionarão. Após autorização, execute cada script com `psql` conectado ao banco correto, sem colocar senhas no comando:

```powershell
psql -h localhost -U postgres -d gconfeitaria -v ON_ERROR_STOP=1 -f db\migrations\clients-marketing-consent.sql
psql -h localhost -U postgres -d gconfeitaria -v ON_ERROR_STOP=1 -f db\migrations\clients-marketing-consent-withdrawal.sql
```

O consentimento para promoções e novidades por WhatsApp ou e-mail é opcional e não bloqueia o cadastro ou a edição. Em novos cadastros, a ausência de opt-in é registrada como `false`; na edição, omitir `marketing_consent` preserva o estado atual. Enviar `false` registra a retirada com data e usuário; enviar `true` registra a autorização e limpa os dados da retirada anterior. Registros existentes com valor nulo permanecem como autorização desconhecida até uma escolha explícita. A marcação não comprova, por si só, a autorização nem garante conformidade com a LGPD.

Os endpoints de clientes abaixo exigem sessão autenticada e papel `ADMIN` ou `ATENDENTE`; ambos podem consultar, cadastrar, editar ou excluir clientes. A interface também oculta e bloqueia as telas de clientes para outros papéis, e a API aplica a autorização efetiva. Os dados incluem orientação sexual, quando informada; proteja o acesso antes de usar dados reais. As respostas de clientes não devem ser armazenadas em cache. Clientes e endereços excluídos logicamente não aparecem nas consultas. As opções de sexo e orientação sexual continuam disponíveis a todos os usuários autenticados.

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/api/clients` | Cria o cliente e seus endereços; retorna `201` com `{ "client": ... }`. |
| GET | `/api/clients` | Lista clientes com seus endereços em `{ "clients": [...] }`. |
| GET | `/api/clients/:id` | Retorna `{ "client": ... }` ou `404`. |
| PUT | `/api/clients/:id` | Atualiza parcialmente os campos informados; retorna o cadastro atualizado. |
| DELETE | `/api/clients/:id` | Exclui logicamente o cliente e seus endereços; retorna `204`. |
| GET | `/api/sex` | Lista as opções existentes em `{ "options": [{ "id": "1", "name": "..." }] }`. |
| GET | `/api/sexual-orientations` | Lista as opções de orientação sexual no mesmo formato. |

No POST são obrigatórios `name`, `birth_date` (`AAAA-MM-DD`), `sex_id`, `telefone` e uma lista `addresses` não vazia. A data de nascimento não pode ser futura, considerando o horário de Brasília (`America/Sao_Paulo`). `marketing_consent` é opcional, deve ser booleano e assume `false` quando omitido. No PUT, o campo também é opcional: se omitido, o estado atual é preservado; `false` registra a retirada e `true` registra a autorização. É possível atualizar somente o consentimento. Os campos opcionais são `social_name`, `sexual_orientation_id`, `cpf` e `email`. Cada endereço exige `cep`, `city`, `state` (sigla de estado brasileiro), `street`, `neighborhood` e `number`; `complement` e `reference_point` são opcionais. IDs são strings. Sexo e orientação, quando informados, devem existir nas tabelas correspondentes.

CEP aceita oito dígitos com ou sem hífen; CPF aceita onze dígitos com ou sem pontuação e é único entre clientes não excluídos. Ambos são salvos somente com dígitos; o CPF é validado apenas quanto ao formato, não aos dígitos verificadores.

No PUT, campos omitidos são preservados e campos opcionais podem ser limpos com `null`. Se `addresses` for omitido, os endereços não mudam. Se for enviado, deve conter a lista completa não vazia: inclua `id` e todos os campos obrigatórios nos endereços existentes; os itens sem `id` serão criados e os endereços existentes omitidos serão excluídos logicamente. Cliente e endereços são atualizados na mesma transação. Dados inválidos retornam `400`, CPF duplicado retorna `409` e ausência de sessão retorna `401`.

Exemplo de POST, com IDs substituídos pelos valores disponíveis:

```json
{
  "name": "Pessoa Teste",
  "birth_date": "1990-01-02",
  "sex_id": "1",
  "telefone": "11999999999",
  "marketing_consent": true,
  "addresses": [
    {
      "cep": "12345-678",
      "city": "Cidade",
      "state": "SP",
      "street": "Rua Exemplo",
      "neighborhood": "Centro",
      "number": "10"
    }
  ]
}
```

## Testes e build

```bash
npm test
npm run build
```

## Publicação

O GitHub Pages hospeda somente arquivos estáticos e não executa a API. Para usar o sistema completo, uma opção é hospedar frontend e API juntos como um **Web Service Free do Render** e usar **Neon Free** para PostgreSQL. O endereço será o fornecido pelo Render, não o do GitHub Pages.

Os planos gratuitos têm limites, podem mudar e não garantem disponibilidade ou gratuidade eterna. No Render, sem forma de pagamento, o serviço pode ser suspenso ao atingir limites; ele também adormece após inatividade. O próprio Render recomenda não usar instâncias Free para aplicações de produção. O PostgreSQL Free do Render expira após 30 dias, portanto não o use para esta migração. Consulte [limites do Render](https://render.com/docs/free) e [preços do Neon](https://neon.com/pricing) antes de criar contas ou selecionar serviços; não adicione cartão nem escolha planos pagos.

Para preparar a implantação:

1. Faça commit e push das alterações revisadas para o repositório. Crie um banco Neon Free e mantenha sua URL privada. Migre para ele a estrutura e os dados atuais a partir de um backup privado **posterior à migração de senhas**, incluindo a tabela `gconfeitaria_migrations`. Restaure primeiro em um banco isolado e confira os usuários, tipos, hashes e a marca da migração; não sobrescreva dados existentes. O backup anterior à migração contém senhas em texto puro e não deve ser compartilhado.
2. Crie um Web Service no Render conectado ao repositório, selecionando explicitamente **Free**, com Node.js 22, comando de build `npm ci && npm run build` e comando de início `npm run start:api`.
3. Configure no Render as variáveis privadas `DATABASE_URL` (URL PostgreSQL Neon), `SESSION_SECRET` (chave aleatória de pelo menos 32 caracteres), `NODE_ENV=production`, `TRUST_PROXY=true` e `FRONTEND_ORIGINS=https://<nome-do-servico>.onrender.com`, sem barra final. Use a URL HTTPS exata atribuída ao serviço. Não defina `VITE_API_BASE_URL` nem `VITE_BASE_PATH` nessa implantação: a API e o frontend usam a mesma origem e o build usa `/`.
4. Após o deploy, confira `GET /api/health`, entre com uma conta ativa, teste os acessos de administrador e usuário comum e confirme que dados e sessão funcionam. Faça backups periódicos privados e teste sua restauração. Não considere o serviço publicado ou os dados migrados antes dessas verificações.

Gere `SESSION_SECRET` com `node -p "require('node:crypto').randomBytes(48).toString('base64url')"` e informe o valor apenas na configuração privada do servidor. Nunca coloque credenciais no repositório, no frontend ou em variáveis `VITE_*`. Em produção o servidor exige TLS para o PostgreSQL, cookies seguros e uma origem HTTPS autorizada.
