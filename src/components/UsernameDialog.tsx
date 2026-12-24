import { useEffect, useState } from "react";
import { socialCheckUsername, socialClaimUsername, type UsernameCheck } from "../lib/social";
import { useSocial } from "../social";

export default function UsernameDialog({ onClose }: { onClose: () => void }) {
  const { overview, refresh } = useSocial();
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState<UsernameCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = overview?.me.username ?? "";

  useEffect(() => {
    const clean = draft.trim().replace(/^@/, "").toLowerCase();
    if (!clean) {
      setCheck(null);
      return;
    }
    setChecking(true);
    const t = window.setTimeout(() => {
      socialCheckUsername(clean)
        .then(setCheck)
        .catch(() => setCheck(null))
        .finally(() => setChecking(false));
    }, 300);
    return () => window.clearTimeout(t);
  }, [draft]);

  const claim = async () => {
    if (!check?.valid || !check.available || busy) return;
    setBusy(true);
    setError(null);
    try {
      await socialClaimUsername(draft);
      await refresh(false);
      onClose();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop top" role="dialog" aria-modal="true" aria-labelledby="uname-h">
      <div className="glass dialog username-dialog">
        <h2 id="uname-h">Choose your @username</h2>
        <p className="hint">
          Friends will find you using this unique handle. You can set your custom username{" "}
          <strong>only once</strong> — after saving, it is permanently locked.
          {current && (
            <>
              {" "}
              If you skip now, you will keep <code>@{current}</code> until you choose one later.
            </>
          )}
        </p>

        <input
          className="glass field full"
          placeholder="e.g. anurag_99"
          aria-label="Username"
          spellCheck={false}
          autoComplete="off"
          maxLength={21}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^a-zA-Z0-9_@]/g, ""))}
          onKeyDown={(e) => e.key === "Enter" && void claim()}
          autoFocus
        />

        {checking && <p className="hint">Checking availability...</p>}
        {!checking && check && (
          <p className={"hint" + (check.valid && check.available ? " ok" : " err")}>
            {check.valid && check.available
              ? `@${check.username} is available`
              : check.reason ?? "Not available"}
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button className="glass pill" disabled={busy} onClick={onClose}>
            Skip for now
          </button>
          <button
            className="glass pill primary"
            disabled={busy || checking || !check?.valid || !check?.available}
            onClick={() => void claim()}
          >
            {busy ? "Locking..." : "Lock @username"}
          </button>
        </div>
      </div>
    </div>
  );
}
