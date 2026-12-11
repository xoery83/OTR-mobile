import {
  mcpProviderCallbackPath,
  completeProviderPopup,
  openMcpProviderPopup,
} from "../../src/data/auth/mcpBrowserProvider";
import { operationApprovalIdFromUrl } from "../../src/data/auth/mcpOperationApprovalLocation";
import { McpOperationApproval } from "../../src/features/auth/McpOperationApproval";
import {
  createMcpIssuerApprovalRepository,
  createMcpOperationApprovalRepository,
  mcpIssuerApprovalBootstrap,
} from "../../src/data/auth/mcpOperationApprovalRepository";
import { createIssuerBrowserRepository, issuerBootstrap } from "./issuerRepository";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import brandMark from "../../assets/TripXO-AppIcon.png";
import googleMark from "../../assets/google-sign-in-mark.png";
import appleEnglish from "./apple-continue-en.png";
import appleChinese from "./apple-continue-zh.png";
import { McpOAuthConsent } from "../../src/features/auth/McpOAuthConsent";
import {
  createMcpOAuthConsentRepository,
  mcpConsentConfigSchema,
  mcpBetaConsentConfigSchema,
} from "../../src/data/auth/mcpOAuthConsentRepository";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../src/data/api/requestBoundary";
import { googleSignInPalette } from "../../src/ui/palette";
import { visual } from "../../src/ui/visual";
import { resolveUiLocale, setUiLocale, t } from "../../src/ui/locale";

const locale = resolveUiLocale(navigator.language);
setUiLocale(locale);
document.documentElement.lang = locale;
const branding = {
  brandMark: <img src={brandMark as unknown as string} alt="" width="64" height="64" />,
  googleMark: <img src={googleMark as unknown as string} alt="" width="15" height="15"
    style={{ borderRadius: "50%", backgroundColor: googleSignInPalette.markBackground }} />,
  appleButton: <img src={(locale === "zh-Hans" ? appleChinese : appleEnglish) as unknown as string}
    alt="" height={visual.authSignIn.rowHeight}
    style={{ display: "block", width: "100%", objectFit: "contain" }} />,
};
document.title = t("oauthConsent.title");
const root = createRoot(document.getElementById("root")!);
let locationChanged = false;
window.addEventListener("hashchange", () => {
  if (location.pathname !== "/oauth/consent" || locationChanged) return;
  locationChanged = true;
  root.unmount();
  location.reload();
});
async function start() {
  const boundary = createRequestBoundary(10000);
  try {
    const url = new URL(location.href);
    if (url.pathname === mcpProviderCallbackPath) {
      completeProviderPopup(window);
      return;
    }
    const bootstrap = url.pathname.startsWith("/oauth/interaction/")
      ? document.getElementById("tripxo-issuer-bootstrap")
      : null;
    if (bootstrap) {
      const cfg = issuerBootstrap.parse(JSON.parse(bootstrap.textContent ?? ""));
      if (url.pathname !== cfg.view.action || url.search) throw Error();
      const repository = createIssuerBrowserRepository(cfg, url.origin);
      root.render(<McpOAuthConsent {...branding} repository={repository}
        initialView={repository.initialView} issuerRecovery openProvider={() => openMcpProviderPopup(window)}
        navigate={repository.navigate} />);
      return;
    }
    const operation = url.pathname === "/mcp/approve";
    const approvalId = operation ? operationApprovalIdFromUrl(url) : undefined;
    const approvalBootstrap = operation
      ? document.getElementById("tripxo-approval-bootstrap")
      : null;
    if (approvalBootstrap && approvalId) {
      const config = mcpIssuerApprovalBootstrap.parse(
        JSON.parse(approvalBootstrap.textContent ?? ""),
      );
      root.render(<McpOperationApproval repository={
        createMcpIssuerApprovalRepository(config, url.origin, approvalId)
      } />);
      return;
    }
    const idKey = "authorization_id";
    // ChatGPT can add its attribution query to the signed-in browser handoff.
    const managedQueryAllowed =
      !url.search ||
      (url.searchParams.get("utm_source") === "chatgpt.com" &&
        [...url.searchParams].length === 1);
    const managedId =
      url.pathname === "/oauth/consent" && managedQueryAllowed
        ? /^#managed=([a-f0-9-]{36})$/.exec(url.hash)?.[1]
        : undefined;
    if (
      !operation &&
      !managedId &&
      (url.searchParams.getAll(idKey).length !== 1 ||
        [...url.searchParams.keys()].some((key) => key !== idKey))
    )
      throw Error();
    const response = await boundary.run(() =>
      fetch("/oauth/consent/config", {
        signal: boundary.signal,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      }),
    );
    if (!response.ok) throw Error();
    const raw = await readBoundedJson(response, 16384, boundary);
    if (locationChanged) return;
    const config =
      raw && typeof raw === "object" && "authOrigin" in raw
        ? mcpBetaConsentConfigSchema.parse(raw)
        : mcpConsentConfigSchema.parse(raw);
    if (operation) {
      root.render(
        <McpOperationApproval
          repository={createMcpOperationApprovalRepository(
            mcpBetaConsentConfigSchema.parse(raw),
            approvalId!,
          )}
        />,
      );
      return;
    }
    const repository = createMcpOAuthConsentRepository(
      config,
      managedId ? z.uuid().parse(managedId) : url.searchParams.get(idKey)!,
      undefined,
      fetch,
      !!managedId,
    );
    root.render(
      <McpOAuthConsent
        {...branding}
        repository={repository}
        showBeta={"managedDev" in config && Boolean(config.managedDev)}
        showUnavailableProviders={Boolean(
          "managedDev" in config && config.managedNativeOAuth && !config.browserProviders && !managedId,
        )}
        openProvider={() => openMcpProviderPopup(window)}
        navigate={(target) => location.replace(target)}
      />,
    );
  } catch {
    if (locationChanged) return;
    root.render(
      location.pathname === "/mcp/approve" ? (
        <McpOperationApproval />
      ) : (
        <McpOAuthConsent {...branding} navigate={() => undefined} />
      ),
    );
  } finally {
    boundary.close();
  }
}
void start();
