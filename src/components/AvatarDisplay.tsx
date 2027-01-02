import { getInitials } from '../lib/api';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildAvatarSrcDoc(rawHtml: string, imageUrl: string): string {
  const safeUrl =
    imageUrl && (/^https?:\/\//i.test(imageUrl) || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(imageUrl))
      ? escapeAttr(imageUrl)
      : '';
  // Strip any script tags or inline event handlers as defense-in-depth (iframe is also sandbox="")
  const stripped = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const injected = stripped.replace(/\{\{\s*IMAGE\s*\}\}/gi, safeUrl);

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;display:flex;align-items:center;justify-content:center;}
*{box-sizing:border-box;}
</style></head><body>${injected}</body></html>`;
}

export const AVATAR_HTML_EXAMPLES: { name: string; html: string }[] = [
  {
    name: 'Gold Spin Ring',
    html: `<style>
  .ring {
    width: 100%; height: 100%;
    padding: 3px;
    border-radius: 22%;
    background: conic-gradient(from 0deg, #CFA35B, #FFF0C4, #8A5A19, #CFA35B);
    animation: spin 3s linear infinite;
  }
  .inner {
    width: 100%; height: 100%;
    border-radius: 19%;
    overflow: hidden;
    background: #0B0D11;
  }
  .inner img {
    width: 100%; height: 100%;
    object-fit: cover;
    display: block;
    animation: counterSpin 3s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes counterSpin { to { transform: rotate(-360deg); } }
</style>
<div class="ring"><div class="inner"><img src="{{IMAGE}}" alt="avatar" /></div></div>`,
  },
  {
    name: 'RGB Neon Glow',
    html: `<style>
  .frame {
    position: relative;
    width: 100%; height: 100%;
    padding: 3px;
    border-radius: 50%;
    background: linear-gradient(45deg, #ff00cc, #3333ff, #00ffcc, #ff00cc);
    background-size: 300% 300%;
    animation: glow 4s ease infinite;
  }
  .frame img {
    width: 100%; height: 100%;
    border-radius: 50%;
    object-fit: cover;
    border: 2px solid #0B0D11;
    display: block;
  }
  @keyframes glow {
    0% { background-position: 0% 50%; filter: drop-shadow(0 0 4px #ff00cc); }
    50% { background-position: 100% 50%; filter: drop-shadow(0 0 6px #00ffcc); }
    100% { background-position: 0% 50%; filter: drop-shadow(0 0 4px #ff00cc); }
  }
</style>
<div class="frame"><img src="{{IMAGE}}" alt="avatar" /></div>`,
  },
  {
    name: 'Pulse VIP Aura',
    html: `<style>
  .wrap {
    width: 100%; height: 100%;
    padding: 4px;
    display: flex; align-items: center; justify-content: center;
  }
  .avatar {
    width: 100%; height: 100%;
    border-radius: 22%;
    object-fit: cover;
    border: 2px solid #38BDF8;
    animation: pulse 2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(56,189,248,0.65); }
    50% { box-shadow: 0 0 0 5px rgba(56,189,248,0); }
  }
</style>
<div class="wrap"><img class="avatar" src="{{IMAGE}}" alt="avatar" /></div>`,
  },
];

interface AvatarDisplayProps {
  src?: string;
  html?: string;
  name: string;
  color?: string;
  className?: string;
  textClassName?: string;
  roundedClass?: string;
}

export function AvatarDisplay({
  src,
  html,
  name,
  color = '#CFA35B',
  className = 'w-10 h-10',
  textClassName = 'text-xs',
  roundedClass = 'rounded-lg',
}: AvatarDisplayProps) {
  const trimmedHtml = (html || '').trim();
  if (trimmedHtml) {
    return (
      <div className={`${className} ${roundedClass} relative overflow-hidden shrink-0 bg-transparent`}>
        <iframe
          title={`${name} animated avatar`}
          sandbox=""
          srcDoc={buildAvatarSrcDoc(trimmedHtml, src || '')}
          className="w-full h-full border-0 pointer-events-none block"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div
      className={`${className} ${roundedClass} flex items-center justify-center ${textClassName} font-semibold text-[#0B0D11] shrink-0 overflow-hidden`}
      style={{ backgroundColor: color }}
    >
      {src ? (
        <img src={src} alt={name} className="w-full h-full object-cover" />
      ) : (
        getInitials(name)
      )}
    </div>
  );
}
