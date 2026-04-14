import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';
import { Browser, Page, launch } from 'puppeteer';
import { join } from 'path';
import { MessagesStreamService } from '../messages/messages-stream.service';
import { AVITO_SELECTORS } from './avito-selectors';
import { AvitoConfig, ParsedMessage } from './avito.types';
import { normalizeContactName, parseDirection, toParsedMessages } from './avito-parser';

@Injectable()
export class AvitoWatcherService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(AvitoWatcherService.name);
  private browser: Browser | null = null;
  private page: Page | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private conversationRetryTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  private conversationReady = false;
  private handlingBrowserLoss = false;
  private readonly seenMessageIds = new Set<string>();

  constructor(
    private readonly configService: ConfigService,
    private readonly stream: MessagesStreamService,
  ) {}

  async onModuleInit() {
    void this.bootstrap();
  }

  async onApplicationShutdown() {
    this.shuttingDown = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    if (this.conversationRetryTimer) {
      clearInterval(this.conversationRetryTimer);
      this.conversationRetryTimer = null;
    }

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    await this.cleanupBrowser();
  }

  private async bootstrap() {
    const config = this.readConfig();
    this.stream.setTargetContact(config.targetContact);
    this.stream.emitStatus('ready', 'Инициализация Puppeteer...');

    try {
      await this.startBrowser(config);
      await this.ensureSession(config);
      await this.openMessagesPage(config);
      this.startConversationRecovery(config);
      await this.tryOpenTargetConversation(config, false);
      this.startPolling(config);
      this.stream.emitStatus('ready', 'Puppeteer watcher готов к работе');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Avito bootstrap error';
      this.stream.emitError(message);
      this.logger.error(message, error instanceof Error ? error.stack : undefined);
      await this.cleanupBrowser();

      if (!this.shuttingDown) {
        const retryDelayMs = Number(this.configService.get<string>('AVITO_RETRY_DELAY_MS') ?? 30000);
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          void this.bootstrap();
        }, retryDelayMs);
        this.stream.emitStatus('warn', `Повторная попытка запуска через ${retryDelayMs} ms`);
      }
    }
  }

  private readConfig(): AvitoConfig {
    return {
      loginUrl: this.configService.get<string>('AVITO_LOGIN_URL') ?? 'https://www.avito.ru/',
      messagesUrl:
        this.configService.get<string>('AVITO_MESSAGES_URL') ?? 'https://www.avito.ru/profile',
      email: this.configService.get<string>('AVITO_EMAIL'),
      password: this.configService.get<string>('AVITO_PASSWORD'),
      targetContact: this.configService.get<string>('AVITO_TARGET_CONTACT') ?? 'Рушан',
      headless: (this.configService.get<string>('PUPPETEER_HEADLESS') ?? 'false') === 'true',
      userDataDir:
        this.configService.get<string>('PUPPETEER_USER_DATA_DIR') ??
        join(process.cwd(), '.cache/puppeteer-profile'),
      pollIntervalMs: Number(this.configService.get<string>('POLL_INTERVAL_MS') ?? 3000),
      navigationTimeoutMs: Number(this.configService.get<string>('NAVIGATION_TIMEOUT_MS') ?? 60000),
      executablePath: this.configService.get<string>('PUPPETEER_EXECUTABLE_PATH') ?? undefined,
    };
  }

  private async startBrowser(config: AvitoConfig) {
    const configuredExecutablePath = config.executablePath?.trim();
    const executablePath =
      configuredExecutablePath && existsSync(configuredExecutablePath)
        ? configuredExecutablePath
        : this.resolveExecutablePath();

    if (configuredExecutablePath && !existsSync(configuredExecutablePath)) {
      this.logger.warn(
        `Configured browser executable not found at ${configuredExecutablePath}, using fallback`,
      );
    }

    if (!executablePath) {
      throw new Error(
        'No browser executable found. Set PUPPETEER_EXECUTABLE_PATH or install Chrome/Edge locally.',
      );
    }

    this.browser = await launch({
      headless: config.headless,
      userDataDir: config.userDataDir,
      executablePath,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    this.browser.on('disconnected', () => {
      this.stream.emitStatus('warn', 'Puppeteer browser disconnected');
      void this.handleBrowserLoss(config);
    });

    this.page = await this.browser.newPage();
    await this.page.setViewport({ width: 1440, height: 1200 });
    this.page.setDefaultNavigationTimeout(config.navigationTimeoutMs);
    this.page.setDefaultTimeout(config.navigationTimeoutMs);
    this.page.on('close', () => {
      if (!this.shuttingDown) {
        this.stream.emitStatus('warn', 'Browser page closed');
        void this.handleBrowserLoss(config);
      }
    });
    this.page.on('error', (error) => {
      this.stream.emitError(`Puppeteer page error: ${error.message}`);
      this.logger.error(error.message, error.stack);
      void this.handleBrowserLoss(config);
    });
  }

  private async ensureSession(config: AvitoConfig) {
    if (!this.page) {
      throw new Error('Puppeteer page is not initialized');
    }

    this.stream.emitStatus('info', `Открытие ${config.loginUrl}`);
    await this.page.goto(config.loginUrl, {
      waitUntil: 'domcontentloaded',
      timeout: config.navigationTimeoutMs,
    });

    if (config.email && config.password) {
      await this.tryLogin(config);
    } else {
      this.stream.emitStatus('warn', 'AVITO_EMAIL/AVITO_PASSWORD не заданы, используется сохраненная сессия');
    }

    const response = await this.page.goto(config.messagesUrl, {
      waitUntil: 'domcontentloaded',
      timeout: config.navigationTimeoutMs,
    });
    if (response?.status() === 404) {
      this.stream.emitStatus('warn', 'Avito messages URL returned 404, falling back to /profile');
      await this.page.goto('https://www.avito.ru/profile', {
        waitUntil: 'domcontentloaded',
        timeout: config.navigationTimeoutMs,
      });
    }
  }

  private async tryLogin(config: AvitoConfig) {
    if (!this.page) {
      throw new Error('Puppeteer page is not initialized');
    }

    this.stream.emitStatus('info', 'Попытка авторизации...');

    const emailSelector = AVITO_SELECTORS.loginEmail;
    const passwordSelector = AVITO_SELECTORS.loginPassword;
    const submitSelector = AVITO_SELECTORS.loginSubmit;

    const emailInput = await this.page.$(emailSelector);
    const passwordInput = await this.page.$(passwordSelector);

    if (!emailInput || !passwordInput) {
      this.stream.emitStatus('warn', 'Форму входа не удалось определить, используется существующая сессия');
      return;
    }

    await this.page.click(emailSelector, { clickCount: 3 });
    await this.page.type(emailSelector, config.email ?? '', { delay: 20 });
    await this.page.click(passwordSelector, { clickCount: 3 });
    await this.page.type(passwordSelector, config.password ?? '', { delay: 20 });

    const submitButton = await this.page.$(submitSelector);
    if (submitButton) {
      await submitButton.click();
    } else {
      await this.page.keyboard.press('Enter');
    }

    await this.page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => undefined);
  }

  private async openMessagesPage(config: AvitoConfig) {
    if (!this.page) {
      throw new Error('Puppeteer page is not initialized');
    }

    const response = await this.page.goto(config.messagesUrl, { waitUntil: 'networkidle2' });
    if (response?.status() === 404) {
      this.stream.emitStatus('warn', 'Avito messages URL returned 404, falling back to /profile');
      await this.page.goto('https://www.avito.ru/profile', { waitUntil: 'networkidle2' });
    }
    this.stream.emitStatus('ready', 'Страница сообщений открыта');
  }

  private startConversationRecovery(config: AvitoConfig) {
    if (this.conversationRetryTimer) {
      clearInterval(this.conversationRetryTimer);
    }

    const retryIntervalMs = Number(this.configService.get<string>('AVITO_CONVERSATION_RETRY_MS') ?? 15000);
    this.conversationRetryTimer = setInterval(() => {
      void this.safeRetryConversation(config);
    }, retryIntervalMs);
  }

  private async safeRetryConversation(config: AvitoConfig) {
    if (this.shuttingDown) {
      return;
    }

    if (!this.page || this.page.isClosed() || !this.browser || !this.browser.isConnected()) {
      this.stream.emitStatus('warn', 'Puppeteer session lost, restarting bootstrap');
      await this.restartBootstrap();
      return;
    }

    try {
      await this.tryOpenTargetConversation(config, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Conversation retry failed';
      this.stream.emitError(message);
      this.logger.warn(message);
      await this.restartBootstrap();
    }
  }

  private async restartBootstrap() {
    if (this.shuttingDown) {
      return;
    }

    await this.cleanupBrowser();
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
    }

    const retryDelayMs = Number(this.configService.get<string>('AVITO_RETRY_DELAY_MS') ?? 30000);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.bootstrap();
    }, retryDelayMs);
    this.stream.emitStatus('warn', `Повторная попытка запуска через ${retryDelayMs} ms`);
  }

  private async tryOpenTargetConversation(config: AvitoConfig, strict: boolean) {
    if (!this.page) {
      throw new Error('Puppeteer page is not initialized');
    }

    const candidate = normalizeContactName(config.targetContact);
    const variants = [candidate, 'Рушан Натфуллин', 'Рушан'];

    for (const query of variants) {
      const opened = await this.tryOpenConversation(query);
      if (opened) {
        this.conversationReady = true;
        this.stream.emitStatus('ready', `Открыт чат: ${query}`);
        return;
      }
    }

    this.conversationReady = false;
    const diagnostic = await this.collectConversationDiagnostic(candidate);
    const message = `Не удалось найти диалог для "${candidate}". ${diagnostic}`;
    if (strict) {
      throw new Error(message);
    }

    this.stream.emitStatus('warn', message);
  }

  private async tryOpenConversation(query: string) {
    if (!this.page || this.page.isClosed() || !this.browser || !this.browser.isConnected()) {
      throw new Error('Puppeteer page is not initialized');
    }

    const searchSelector = AVITO_SELECTORS.conversationSearch;
    const itemSelector = AVITO_SELECTORS.conversationItem;

    const searchInput = await this.page.$(searchSelector);
    if (searchInput) {
      await searchInput.click({ clickCount: 3 });
      await searchInput.type(query, { delay: 20 });
      await this.page.waitForNetworkIdle({ idleTime: 1000, timeout: 5000 }).catch(() => undefined);
    }

    const items = await this.page.$$(itemSelector);
    for (const item of items) {
      const text = normalizeContactName(
        await item.evaluate((node) => (node.textContent ?? '').slice(0, 500)),
      );
      if (!text.includes(query) && !query.includes(text)) {
        continue;
      }

      await item.click().catch(() => undefined);
      await this.page.waitForNetworkIdle({ idleTime: 1000, timeout: 5000 }).catch(() => undefined);
      return true;
    }

    await this.page.waitForNetworkIdle({ idleTime: 1000, timeout: 5000 }).catch(() => undefined);
    const fallback = await this.page.evaluate((needle) => {
      const normalizedNeedle = String(needle).toLowerCase();
      const elements = Array.from(document.querySelectorAll('a, button, li, article, [role="button"]'));
      for (const element of elements) {
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!text || text.length > 160 || !text.includes(normalizedNeedle)) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          continue;
        }
        return {
          text: text.slice(0, 160),
          tag: element.tagName,
          visible: rect.width > 0 && rect.height > 0,
        };
      }

      return null;
    }, query);

    if (fallback) {
      this.logger.warn(
        `Potential match on page for "${query}": <${fallback.tag}> visible=${fallback.visible} text="${fallback.text}"`,
      );
    }

    return false;
  }

  private startPolling(config: AvitoConfig) {
    this.pollTimer = setInterval(() => {
      void this.pollMessages(config);
    }, config.pollIntervalMs);

    this.stream.emitStatus('ready', `Опрос сообщений запущен, интервал ${config.pollIntervalMs} ms`);
    void this.pollMessages(config);
  }

  private async pollMessages(config: AvitoConfig) {
    if (!this.page || this.page.isClosed() || !this.browser || !this.browser.isConnected()) {
      this.stream.emitError('Puppeteer page is closed');
      return;
    }

    if (!this.conversationReady) {
      return;
    }

    try {
      const messages = await this.extractMessages(config.targetContact);
      for (const message of messages) {
        if (this.seenMessageIds.has(message.id)) {
          continue;
        }

        this.seenMessageIds.add(message.id);
        this.stream.pushMessage(message);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Avito polling error';
      this.stream.emitError(message);
      this.logger.error(message, error instanceof Error ? error.stack : undefined);
    }
  }

  private async extractMessages(contact: string): Promise<ParsedMessage[]> {
    if (!this.page) {
      throw new Error('Puppeteer page is not initialized');
    }

    const items = await this.page.$$eval(AVITO_SELECTORS.messageItem, (nodes) => {
      return nodes.map((node) => {
        const text = (node.querySelector('p, span, div')?.textContent ?? node.textContent ?? '').trim();
        const direction = node.getAttribute('data-direction') ?? undefined;
        const createdAt = node.getAttribute('datetime') ?? node.getAttribute('data-time') ?? undefined;
        const id = node.getAttribute('data-message-id') ?? node.getAttribute('id') ?? undefined;
        return { text, direction, createdAt, id };
      });
    });

    return toParsedMessages(
      contact,
      items.map((item) => ({ ...item, direction: parseDirection(item.direction) })),
    ).filter((message) => message.text.length > 0);
  }

  private async sleep(ms: number) {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  private async cleanupBrowser() {
    this.conversationReady = false;

    if (this.conversationRetryTimer) {
      clearInterval(this.conversationRetryTimer);
      this.conversationRetryTimer = null;
    }

    if (this.page && !this.page.isClosed()) {
      await this.page.close().catch(() => undefined);
    }

    this.page = null;

    if (this.browser) {
      this.browser.removeAllListeners('disconnected');
      await this.browser.close().catch(() => undefined);
      this.browser = null;
    }
  }

  private async handleBrowserLoss(config: AvitoConfig) {
    if (this.shuttingDown || this.handlingBrowserLoss) {
      return;
    }

    this.handlingBrowserLoss = true;

    if (this.restartTimer) {
      this.handlingBrowserLoss = false;
      return;
    }

    this.conversationReady = false;
    this.stream.emitStatus('warn', 'Restarting Puppeteer after browser loss');
    await this.cleanupBrowser();

    const retryDelayMs = Number(this.configService.get<string>('AVITO_RETRY_DELAY_MS') ?? 30000);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.handlingBrowserLoss = false;
      void this.bootstrap();
    }, retryDelayMs);

    this.stream.emitStatus('warn', `Повторный запуск Puppeteer через ${retryDelayMs} ms`);
  }

  private resolveExecutablePath() {
    const candidates = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ].filter((candidate): candidate is string => Boolean(candidate));

    return candidates.find((candidate) => existsSync(candidate));
  }

  private async collectConversationDiagnostic(candidate: string) {
    if (!this.page) {
      return 'Page is unavailable';
    }

    try {
      const text = await this.page.evaluate(() => {
        const bodyText = document.body?.innerText ?? '';
        return bodyText.replace(/\s+/g, ' ').trim().slice(0, 4000);
      });

      const hasCandidate = text.toLowerCase().includes(candidate.toLowerCase());
      return hasCandidate
        ? 'Target name is present in page text, but clickable conversation was not detected.'
        : 'Target name is absent from visible page text.';
    } catch {
      return 'Unable to inspect page content.';
    }
  }
}
