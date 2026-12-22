import { useProfile } from "../profile";

// Your avatar: your picture, or your initial on your accent color.
export default function Avatar({
  size = 36,
  className,
  name,
  color,
}: {
  size?: number;
  className?: string;
  name?: string; // for previews; defaults to your saved name
  color?: string;
}) {
  const { profile, avatarUrl } = useProfile();
  const c = color ?? profile.accentColor;
  const initial = ((name ?? profile.displayName).trim()[0] ?? "P").toUpperCase();
  return (
    <span
      className={"avatar" + (className ? " " + className : "")}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 45%, #000))`,
      }}
    >
      {avatarUrl ? <img className="avatar-img" src={avatarUrl} alt="" draggable={false} /> : initial}
    </span>
  );
}
