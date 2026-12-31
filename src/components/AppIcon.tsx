import { useState } from 'react';
import { Package } from 'lucide-react';

interface AppIconProps {
  src: string;
  name: string;
  className?: string;
}

export function AppIcon({ src, name, className = 'w-14 h-14' }: AppIconProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${className} rounded-xl bg-gradient-to-br from-[#232938] to-[#141822] border border-white/10 flex items-center justify-center shrink-0`}
        aria-label={`${name} icon`}
      >
        <Package className="w-6 h-6 text-[#CFA35B]" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} icon`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} rounded-xl object-cover border border-white/10 bg-[#171B24] shrink-0`}
    />
  );
}
