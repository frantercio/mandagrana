interface AvatarProps {
  name: string;
  picture?: string;
  size?: number;
}

const COLORS = ['#059669', '#0284c7', '#7c3aed', '#db2777', '#d97706', '#4f46e5'];

function pickColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return COLORS[Math.abs(hash) % COLORS.length];
}

export function Avatar({ name, picture, size = 40 }: AvatarProps) {
  const initials = (name || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  if (picture) {
    return (
      <img
        src={picture}
        alt={name}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          objectFit: 'cover',
          flexShrink: 0,
          background: '#e5e7eb',
        }}
      />
    );
  }

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: pickColor(name),
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: Math.max(12, Math.round(size * 0.38)),
        flexShrink: 0,
      }}
    >
      {initials || 'U'}
    </div>
  );
}
