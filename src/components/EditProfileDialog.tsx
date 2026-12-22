import { useEffect, useState } from "react";
import { pickImage, type ImageKind } from "../lib/api";
import { useProfile } from "../profile";
import Avatar from "./Avatar";
import ImageCropper from "./ImageCropper";

const COLORS = ["#0a84ff", "#bf5af2", "#ff375f", "#ff9f0a", "#30d158", "#64d2ff"];

export default function EditProfileDialog({ onClose }: { onClose: () => void }) {
  const {
    profile,
    avatarUrl,
    bannerUrl,
    save: saveProfile,
    setImage,
    clearImage,
    setAvatarAsBanner,
  } = useProfile();
  const [name, setName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [color, setColor] = useState(profile.accentColor);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState<{ kind: ImageKind; src: string } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !crop && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, crop]);

  const run = async (job: () => Promise<void>) => {
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  // Pick a picture with the system file window, then crop it.
  const choose = (kind: ImageKind) =>
    run(async () => {
      const src = await pickImage();
      if (src) setCrop({ kind, src });
    });

  const save = () =>
    run(async () => {
      await saveProfile(name, bio, color);
      onClose();
    });

  const bannerShown = profile.useAvatarAsBanner ? avatarUrl : bannerUrl;

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="glass dialog edit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="edit-title">Edit profile</h2>

        <span className="label">Profile picture</span>
        <div className="pic-row">
          <Avatar size={72} name={name} color={color} />
          <div className="pic-actions">
            <button className="glass pill" onClick={() => choose("avatar")}>
              {avatarUrl ? "Change picture" : "Choose picture"}
            </button>
            {avatarUrl && (
              <button className="glass pill" onClick={() => run(() => clearImage("avatar"))}>
                Remove
              </button>
            )}
          </div>
        </div>

        <span className="label">Banner</span>
        <div
          className="banner-preview"
          style={bannerShown ? { backgroundImage: `url(${bannerShown})` } : undefined}
          aria-hidden="true"
        />
        <label className="check">
          <input
            type="checkbox"
            checked={profile.useAvatarAsBanner}
            disabled={!avatarUrl}
            onChange={(e) => run(() => setAvatarAsBanner(e.target.checked))}
          />
          Use profile picture as banner
        </label>
        {!profile.useAvatarAsBanner && (
          <div className="pic-actions">
            <button className="glass pill" onClick={() => choose("banner")}>
              {bannerUrl ? "Change banner" : "Choose banner"}
            </button>
            {bannerUrl && (
              <button className="glass pill" onClick={() => run(() => clearImage("banner"))}>
                Remove
              </button>
            )}
          </div>
        )}

        <label className="label" htmlFor="pf-name">Name</label>
        <input
          id="pf-name"
          className="glass field full"
          maxLength={24}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <label className="label" htmlFor="pf-bio">Status</label>
        <input
          id="pf-bio"
          className="glass field full"
          maxLength={80}
          placeholder="What are you playing?"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />

        <span className="label" id="pf-color">Accent color</span>
        <div className="swatches" role="radiogroup" aria-labelledby="pf-color">
          {COLORS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              className={"swatch" + (color === c ? " on" : "")}
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button className="glass pill" onClick={onClose}>Cancel</button>
          <button className="glass pill primary" onClick={save}>Save</button>
        </div>
      </div>

      {crop && (
        <ImageCropper
          src={crop.src}
          title={crop.kind === "avatar" ? "Crop your picture" : "Crop your banner"}
          aspect={crop.kind === "avatar" ? 1 : 4}
          outWidth={crop.kind === "avatar" ? 512 : 1600}
          round={crop.kind === "avatar"}
          onCancel={() => setCrop(null)}
          onDone={(png) => {
            const kind = crop.kind;
            setCrop(null);
            run(() => setImage(kind, png));
          }}
        />
      )}
    </div>
  );
}
