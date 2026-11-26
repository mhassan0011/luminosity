/**
 * CLIClient - Interactive command-line interface for Lumo
 *
 * Uses the shared Application layer for auth, persistence, and client access.
 *
 * Usage: npm run dev:cli (or npm run cli for production)
 *        Single query mode: pass query as argv[2]
 *        Interactive mode: no argv
 */

import { getCliInstructionsConfig } from "../app/config.js";
import logger from "../app/logger.js";
import { contentForLog } from "../app/log-content.js";
import { BUSY_INDICATOR, clearBusyIndicator, print } from "../app/terminal.js";
import type { Application } from "../app/index.js";
import { randomUUID } from "crypto";
import * as readline from "readline";
import type { AssistantMessageData } from "../lumo-client/index.js";
import { RateCapError } from "../lumo-client/rate-cap.js";
import { buildCliInstructions } from "./instructions.js";
import { createLinePrompt } from "./prompt.js";

interface LumoResponse {
  /** Assistant message data ready for persistence */
  message: AssistantMessageData;
  title?: string;
}

export class CLIClient {
  private conversationId: string;
  private store;

  constructor(private app: Application) {
    this.conversationId = randomUUID();
    this.store = app.getConversationStore();
  }

  async run(): Promise<void> {
    // Check if query provided as argument
    const query = process.argv[2];
    if (query && !query.startsWith("-")) {
      await this.singleQuery(process.argv.slice(2).join(" "));
    } else {
      await this.interactiveMode();
    }
  }

  /**
   * Send current conversation to Lumo and get the streamed response.
   */
  private async sendToLumo(
    options: { requestTitle?: boolean } = {},
  ): Promise<LumoResponse> {
    let chunkCount = 0;

    print("Lumo: " + BUSY_INDICATOR, false);

    const turns = this.store.toTurns(this.conversationId);
    const instructions = buildCliInstructions();
    const { injectInto } = getCliInstructionsConfig();
    const result = await this.app.getLumoClient().chatWithHistory(
      turns,
      (chunk) => {
        if (chunkCount === 0) clearBusyIndicator();
        print(chunk, false);
        chunkCount++;
      },
      {
        enableEncryption: true,
        requestTitle: options.requestTitle,
        instructions,
        injectInstructionsInto: injectInto,
      },
    );

    if (chunkCount === 0) clearBusyIndicator();
    print("\n");

    // Handle title (already processed by LumoClient)
    if (result.title) {
      this.store.setTitle(this.conversationId, result.title);
    }

    return {
      message: result.message,
      title: result.title,
    };
  }

  private async singleQuery(query: string): Promise<void> {
    logger.info({ query: contentForLog(query) }, "Sending query");
    print("");

    const startTime = Date.now();
    let chunkCount = 0;
    print(BUSY_INDICATOR, false);

    try {
      const result = await this.app.getLumoClient().chat(
        query,
        (chunk) => {
          if (chunkCount === 0) clearBusyIndicator();
          print(chunk, false);
          chunkCount++;
        },
        { enableEncryption: true },
      );

      if (chunkCount === 0) clearBusyIndicator();
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      print("\n");
      logger.info(
        {
          responseLength: result.message.content.length,
          chunkCount,
          elapsedSeconds: elapsed,
        },
        "Done",
      );
    } catch (error) {
      clearBusyIndicator();
      print("");
      if (error instanceof RateCapError) print(error.message);
      else {
        logger.error({ error }, "Request failed");
        this.handleError(error);
      }
      process.exit(1);
    }
  }

  private async interactiveMode(): Promise<void> {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const prompt = createLinePrompt(rl);

    // Welcome message
    print("");
    print("Welcome to lumo-box cli");
    print("Press Ctrl-D or Ctrl-C to exit.");
    print("");
    let goOn = true;

    while (goOn) {
      goOn = await this.handleUserInput(prompt);
    }

    rl.close();

    print("Goodbye!");
  }

  private async handleUserInput(prompt: () => Promise<string | null>) {
    const input = await prompt();

    if (input === null) {
      return false;
    }

    if (!input.trim()) {
      return true;
    }

    try {
      // Append user message and get response
      this.store.appendUserMessage(this.conversationId, input);

      // Request title for new conversations (first message)
      const existingConv = this.store.get(this.conversationId);
      const requestTitle =
        this.app.isSyncInitialized() &&
        existingConv?.title === "New Conversation";

      let lumoResponse = await this.sendToLumo({ requestTitle });
      this.store.appendAssistantResponse(
        this.conversationId,
        lumoResponse.message,
      );
    } catch (error) {
      clearBusyIndicator();
      print("");
      if (error instanceof RateCapError) print(error.message);
      else {
        logger.error({ error }, "Request failed");
        this.handleError(error);
      }
    }
    return true;
  }

  private handleError(error: unknown): void {
    if (error instanceof Error) {
      if (error.message.includes("401")) {
        logger.error(
          "Hint: Auth tokens may be invalid or expired. Run extraction script to refresh.",
        );
      } else if (error.message.includes("403")) {
        logger.error(
          "Hint: Access forbidden. Check if account has Lumo access.",
        );
      } else if (error.message.includes("404")) {
        logger.error("Hint: API endpoint not found.");
      }
    }
  }
}
