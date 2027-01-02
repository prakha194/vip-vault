import { Users } from 'lucide-react';
import { getInitials } from '../lib/api';

export interface GroupCollageItem {
  url: string;
  color: string;
  name: string;
}

interface GroupAvatarProps {
  src?: string;
  name: string;
  collage?: GroupCollageItem[];
  className?: string;
  roundedClass?: string;
}

export function GroupAvatar({
  src,
  name,
  collage = [],
  className = 'w-10 h-10',
  roundedClass = 'rounded-xl',
}: GroupAvatarProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={name || 'Group'}
        className={`${className} ${roundedClass} object-cover block bg-[#181C26] shrink-0`}
      />
    );
  }

  const items = collage.slice(0, 4);
  if (items.length === 0) {
    return (
      <div
        className={`${className} ${roundedClass} bg-[#1A2130] border border-white/10 text-[#CFA35B] flex items-center justify-center shrink-0`}
      >
        <Users className="w-1/2 h-1/2" />
      </div>
    );
  }

  if (items.length === 1) {
    const it = items[0];
    return it.url ? (
      <img
        src={it.url}
        alt={name || 'Group'}
        className={`${className} ${roundedClass} object-cover block bg-[#181C26] shrink-0`}
      />
    ) : (
      <div
        className={`${className} ${roundedClass} text-[#0B0D11] font-bold text-xs flex items-center justify-center shrink-0`}
        style={{ backgroundColor: it.color || '#CFA35B' }}
      >
        {getInitials(it.name || name)}
      </div>
    );
  }

  return (
    <div
      className={`${className} ${roundedClass} overflow-hidden grid gap-px bg-[#0B0D11] border border-white/10 shrink-0 ${
        items.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'
      }`}
    >
      {items.map((it, idx) => (
        <div
          key={`${it.name}-${idx}`}
          className={`relative overflow-hidden flex items-center justify-center ${
            items.length === 3 && idx === 0 ? 'row-span-2' : ''
          }`}
          style={{ backgroundColor: it.color || '#2A3242' }}
        >
          {it.url ? (
            <img src={it.url} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-[8px] font-bold text-[#0B0D11] leading-none">
              {(it.name || 'G').slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
