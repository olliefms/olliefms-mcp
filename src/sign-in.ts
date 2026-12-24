/** OllieFMS's own page on signing in to this address. It names the address exactly as people type it. */
export const RESOURCE_METADATA = "/.well-known/oauth-protected-resource/mcp";

/**
 * Everything the company has on record, taken out or replaced at once. No tool here gives the first, and a service
 * account does the second, so no program that people sign in with needs to be let near either.
 */
const NEVER_ASKED = /(^|:)company:(export|import)$/;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 15_000;

/**
 * What a program may ask for at sign-in, as OllieFMS lists it. Anyone can make this server want it, so it is asked
 * for once at a time and kept, and so is a failure, for a moment.
 */
export class SignIn {
  private scopes: string[] = [];
  private until = 0;
  private reading: Promise<void> | null = null;

  constructor(
    private readonly config: { url: string; internalUrl: string },
    private readonly log: (line: string) => void,
    private readonly fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  /** Empty when it was never learned. What was learned before stands while OllieFMS can't be asked. */
  async allScopes(): Promise<readonly string[]> {
    if (this.until <= this.now()) {
      this.reading ??= this.read().finally(() => {
        this.reading = null;
      });
      await this.reading;
    }
    return this.scopes;
  }

  private async read(): Promise<void> {
    try {
      const response = await this.fetch(this.config.internalUrl + RESOURCE_METADATA, {
        signal: AbortSignal.timeout(8_000),
        redirect: "error",
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(
          `it answered ${response.status}${response.status === 404 ? ". OllieFMS may need an upgrade, or the proxy sends that path here instead of to OllieFMS" : ""}`,
        );
      }
      const { resource, scopes_supported } = (await response.json()) as {
        resource?: string;
        scopes_supported?: string[];
      };
      this.scopes = (scopes_supported ?? []).filter((scope) => !NEVER_ASKED.test(scope));
      this.until = this.now() + FRESH_MS;
      if (resource !== `${this.config.url}/mcp`)
        this.log(
          `People connect to ${this.config.url}/mcp, but OllieFMS calls it ${resource}: programs will refuse to sign in. OLLIE_URL has to be the address OllieFMS knows itself by`,
        );
    } catch (error) {
      this.until = this.now() + RETRY_MS;
      this.log(`Could not read ${RESOURCE_METADATA} from OllieFMS: ${(error as Error).message}`);
    }
  }
}
