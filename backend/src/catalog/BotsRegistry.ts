import fs from "node:fs";
import path from "node:path";
import type { BotDefinition, BotsCatalogFile } from "@profithub/shared";

export class BotsRegistry {
  private readonly catalogPath: string;
  private catalog: BotsCatalogFile;

  constructor(customPath?: string) {
    const candidates = [
      customPath,
      path.resolve(process.cwd(), "bots_catalog.json"),
      path.resolve(process.cwd(), "../bots_catalog.json"),
      path.resolve(__dirname, "../../../bots_catalog.json"),
    ].filter((p): p is string => Boolean(p));

    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new Error("Could not locate bots_catalog.json");
    }

    this.catalogPath = found;
    this.catalog = this.loadFromDisk();
  }

  private loadFromDisk(): BotsCatalogFile {
    const raw = fs.readFileSync(this.catalogPath, "utf8");
    const parsed = JSON.parse(raw) as BotsCatalogFile;
    parsed.bots = parsed.bots.map((b) => ({
      ...b,
      enabled: b.enabled !== false,
      favorite: Boolean(b.favorite),
    }));
    return parsed;
  }

  getAllBots(): BotDefinition[] {
    return this.catalog.bots;
  }

  getEnabledBots(): BotDefinition[] {
    return this.catalog.bots.filter((b) => b.enabled !== false);
  }

  getCatalog(): BotsCatalogFile {
    return this.catalog;
  }

  toggleBot(
    botId: string,
    updates: { enabled?: boolean; favorite?: boolean }
  ): BotDefinition | null {
    const bot = this.catalog.bots.find((b) => b.id === botId);
    if (!bot) return null;
    if (typeof updates.enabled === "boolean") bot.enabled = updates.enabled;
    if (typeof updates.favorite === "boolean") bot.favorite = updates.favorite;
    this.persist();
    return bot;
  }

  addCustomBot(bot: Omit<BotDefinition, "id" | "custom">): BotDefinition {
    const id = `custom_${Date.now()}`;
    const newBot: BotDefinition = {
      ...bot,
      id,
      enabled: true,
      favorite: false,
      custom: true,
    };
    this.catalog.bots.push(newBot);
    this.catalog.total_bots = this.catalog.bots.length;
    this.persist();
    return newBot;
  }

  private persist(): void {
    try {
      fs.writeFileSync(
        this.catalogPath,
        JSON.stringify(this.catalog, null, 2),
        "utf8"
      );
    } catch (err) {
      console.warn("[BotsRegistry] Unable to persist catalog:", err);
    }
  }
}
