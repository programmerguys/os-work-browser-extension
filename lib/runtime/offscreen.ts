const OFFSCREEN_DOCUMENT_PATH = "/offscreen.html";

let createDocumentPromise: Promise<boolean> | null = null;

interface OffscreenBrowserApi {
  offscreen?: {
    createDocument(options: {
      url: string;
      reasons: string[];
      justification: string;
    }): Promise<void>;
  };
  runtime: typeof browser.runtime & {
    getContexts?: (options: {
      contextTypes: string[];
      documentUrls: string[];
    }) => Promise<unknown[]>;
  };
}

const browserWithOffscreen = browser as typeof browser & OffscreenBrowserApi;

export async function ensureOffscreenDocument(): Promise<boolean> {
  if (!browserWithOffscreen.offscreen?.createDocument) {
    return false;
  }

  if (createDocumentPromise) {
    return await createDocumentPromise;
  }

  createDocumentPromise = createOffscreenDocument();
  try {
    return await createDocumentPromise;
  } finally {
    createDocumentPromise = null;
  }
}

async function createOffscreenDocument(): Promise<boolean> {
  if (await hasOffscreenDocument()) {
    return true;
  }

  await browserWithOffscreen.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: ["DOM_PARSER"],
    justification: "Keep the OSWork browser bridge responsive while the service worker is throttled.",
  });

  return true;
}

async function hasOffscreenDocument(): Promise<boolean> {
  if (!browserWithOffscreen.runtime.getContexts) {
    return false;
  }

  const documentUrl = browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  const contexts = await browserWithOffscreen.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [documentUrl],
  });

  return contexts.length > 0;
}
