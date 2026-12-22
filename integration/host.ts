// A program that shows MCP Apps, cut down to what a view needs: a sandboxed frame, and a bridge to the test.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

type Result = { content: { type: "text"; text: string }[] };
declare global {
  interface Window {
    callTool(name: string, args: unknown): Promise<Result>;
    told(kind: string, what: unknown): void;
    openView(page: string, input: Record<string, unknown>, result: Result, theme: "light" | "dark"): void;
  }
}

// What the standard has a program allow a view that asks for nothing.
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'";

window.openView = (page, input, result, theme) => {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:100%;border:0";
  document.body.replaceChildren(frame);
  const bridge = new AppBridge(
    null,
    { name: "test-host", version: "1.0.0" },
    { serverTools: {}, openLinks: {}, updateModelContext: { text: {} } },
    { hostContext: { theme, locale: "en-US", timeZone: "America/New_York" } },
  );
  bridge.oncalltool = ({ name, arguments: args }) => window.callTool(name, args);
  bridge.onupdatemodelcontext = async ({ content }) => {
    window.told("context", content);
    return {};
  };
  bridge.onopenlink = async ({ url }) => {
    window.told("link", url);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height) frame.style.height = `${height}px`;
  };
  bridge.oninitialized = async () => {
    await bridge.sendToolInput({ arguments: input });
    await bridge.sendToolResult(result);
  };
  const inside = frame.contentWindow as Window;
  void bridge.connect(new PostMessageTransport(inside, inside));
  frame.srcdoc = page.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`);
};
