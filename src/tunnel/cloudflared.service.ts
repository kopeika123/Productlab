import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, ChildProcess } from 'child_process';
import * as readline from 'readline';
import { MessagesStreamService } from '../messages/messages-stream.service';

@Injectable()
export class CloudflaredService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(CloudflaredService.name);
  private process: ChildProcess | null = null;
  private shuttingDown = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly stream: MessagesStreamService,
  ) {}

  onModuleInit() {
    const enabled = (this.configService.get<string>('CLOUDFLARED_ENABLED') ?? 'false') === 'true';
    if (!enabled) {
      this.stream.emitStatus('info', 'Cloudflared выключен');
      return;
    }

    void this.start();
  }

  async onApplicationShutdown() {
    this.shuttingDown = true;
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
    }
  }

  private async start() {
    const binary = this.configService.get<string>('CLOUDFLARED_BINARY') ?? 'cloudflared';
    const url =
      this.configService.get<string>('CLOUDFLARED_URL') ??
      `http://localhost:${this.configService.get<string>('PORT') ?? 3000}`;
    const args = ['tunnel', '--url', url];

    this.stream.emitStatus('info', `Запуск Cloudflared: ${binary} ${args.join(' ')}`);

    try {
      this.process = spawn(binary, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to spawn cloudflared';
      this.stream.emitError(message);
      this.logger.error(message, error instanceof Error ? error.stack : undefined);
      return;
    }

    const spawned = this.process;
    if (!spawned || !spawned.stdout || !spawned.stderr) {
      this.stream.emitError('Cloudflared streams are not available');
      return;
    }

    const stdout = readline.createInterface({ input: spawned.stdout });
    const stderr = readline.createInterface({ input: spawned.stderr });

    stdout.on('line', (line) => {
      this.logger.log(line);
      if (line.includes('https://')) {
        this.stream.emitStatus('ready', `Tunnel URL: ${line.trim()}`);
      }
    });

    stderr.on('line', (line) => {
      this.logger.warn(line);
    });

    spawned.on('error', (error) => {
      const message = error.message || 'Cloudflared process error';
      this.stream.emitError(message);
      this.logger.error(message, error.stack);
    });

    spawned.on('exit', (code, signal) => {
      if (this.shuttingDown) {
        this.logger.warn(`Cloudflared exited with code=${code} signal=${signal}`);
        return;
      }

      this.stream.emitError(`Cloudflared stopped: code=${code ?? 'null'} signal=${signal ?? 'null'}`);
      this.logger.warn(`Cloudflared exited with code=${code} signal=${signal}`);
    });
  }
}
