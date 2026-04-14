# Productlab Avito Stream

Nest.js сервис для трансляции новых сообщений из личного кабинета Avito в реальном времени через WebSocket.

## Что делает

- поднимает Nest.js API и WebSocket gateway;
- запускает Puppeteer с постоянным профилем браузера;
- логинится в Avito через email/password или сохраняет сессию в `userDataDir`;
- открывает чат с контактом `Рушан Натфуллин` или `Рушан`;
- опрашивает DOM на предмет новых сообщений;
- отправляет новые сообщения на фронтенд;
- при необходимости стартует `cloudflared` и логирует public URL.

## Стек

- Nest.js
- TypeScript
- Puppeteer
- Socket.IO
- Cloudflared

## Запуск

### 1. Установить зависимости

```bash
npm install
```

### 2. Создать `.env`

```env
PORT=3000
APP_BASE_URL=http://localhost:3000

AVITO_EMAIL=you@example.com
AVITO_PASSWORD=your-password
AVITO_LOGIN_URL=https://www.avito.ru/
AVITO_MESSAGES_URL=https://www.avito.ru/profile
AVITO_TARGET_CONTACT=Рушан

PUPPETEER_HEADLESS=false
PUPPETEER_USER_DATA_DIR=.cache/puppeteer-profile
POLL_INTERVAL_MS=3000

CLOUDFLARED_ENABLED=false
CLOUDFLARED_BINARY=cloudflared
CLOUDFLARED_URL=http://localhost:3000
```

### 3. Запустить сервис

```bash
npm run start:dev
```

Открыть `http://localhost:3000`.

## Cloudflared

Вариант для демонстрации:

```bash
cloudflared tunnel --url http://localhost:3000
```

Если нужен автозапуск из приложения, включите:

```env
CLOUDFLARED_ENABLED=true
CLOUDFLARED_BINARY=cloudflared
CLOUDFLARED_URL=http://localhost:3000
```

Сервис выведет public URL в лог.

## Поведение Puppeteer

- браузер стартует с постоянным `userDataDir`, чтобы сессия не терялась;
- при наличии `AVITO_EMAIL` и `AVITO_PASSWORD` сервис попробует выполнить логин;
- если нужна ручная проверка, поставьте `PUPPETEER_HEADLESS=false`;
- селекторы в `src/avito/avito-selectors.ts` можно подстроить под текущую версию интерфейса Avito.

## Архитектура

- `AvitoWatcherService` отвечает за браузер, авторизацию и опрос чата.
- `MessagesStreamService` хранит последние события и рассылает их подписчикам.
- `MessagesGateway` транслирует события клиентам по Socket.IO.
- `CloudflaredService` поднимает и мониторит туннель.
- `AppController` отдаёт health endpoint, а фронтенд лежит в `public/index.html`.

## Замечания

Реальный DOM Avito может потребовать подстройки селекторов. В проекте они вынесены в конфиг, чтобы не трогать архитектуру при изменении интерфейса.
