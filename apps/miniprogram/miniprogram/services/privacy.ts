type PrivacyResolve = (result: { event: 'agree'; buttonId: string } | { event: 'disagree' }) => void;
const privacyApi = wx as unknown as {
  onNeedPrivacyAuthorization?: (listener: (resolve: PrivacyResolve) => void) => void;
};

type PrivacyDialog = (visible: boolean) => void;
const pending = new Set<PrivacyResolve>();
const visiblePages = new Set<PrivacyDialog>();
let owner: PrivacyDialog | undefined;

export function registerPrivacyListener() {
  privacyApi.onNeedPrivacyAuthorization?.((resolve) => {
    const dialog = [...visiblePages].pop();
    if (!dialog) {
      resolve({ event: 'disagree' });
      return;
    }
    if (owner && owner !== dialog) resolvePrivacy();
    owner = dialog;
    pending.add(resolve);
    dialog(true);
  });
}

export function showPrivacyOnPage(dialog: PrivacyDialog) {
  visiblePages.add(dialog);
  if (owner === dialog) dialog(true);
}

export function hidePrivacyOnPage(dialog: PrivacyDialog, detached = false) {
  visiblePages.delete(dialog);
  if (detached && owner === dialog) resolvePrivacy();
  else if (!detached) dialog(false);
}

export function resolvePrivacy(buttonId?: string) {
  const waiting = [...pending];
  const dialog = owner;
  pending.clear();
  owner = undefined;
  dialog?.(false);
  for (const resolve of waiting) {
    resolve(buttonId ? { event: 'agree', buttonId } : { event: 'disagree' });
  }
}
