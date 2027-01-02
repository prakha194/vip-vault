import { getInitials } from '../lib/api';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function stripUnsafeHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

const EMPTY_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function buildAvatarSrcDoc(rawHtml: string, imageUrl: string): string {
  const safeUrl =
    imageUrl && (/^https?:\/\//i.test(imageUrl) || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(imageUrl))
      ? escapeAttr(imageUrl)
      : EMPTY_PIXEL;
  const stripped = stripUnsafeHtml(rawHtml);
  const injected = stripped.replace(/\{\{\s*IMAGE\s*\}\}/gi, safeUrl);

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;display:flex;align-items:center;justify-content:center;}
*{box-sizing:border-box;}
</style></head><body>${injected}</body></html>`;
}

function buildSafeContentSrcDoc(rawHtml: string): string {
  const stripped = stripUnsafeHtml(rawHtml);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent;color:#E5E7EB;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.5;word-break:break-word;}
*{box-sizing:border-box;max-width:100%;}
a{color:#CFA35B;text-decoration:underline;}
img{border-radius:8px;height:auto;}
</style></head><body>${stripped}</body></html>`;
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

export const OUTER_FRAME_EXAMPLES: { name: string; html: string }[] = [
  {
    name: 'Gold Spin Border',
    html: `<style>
  .outer {
    position: fixed;
    inset: 0;
    border-radius: 20%;
    padding: 3px;
    background: conic-gradient(from 0deg, #CFA35B, #FFF3C4, transparent, #8A5A19, #CFA35B);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;
    animation: spin 3s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
<div class="outer"></div>`,
  },
  {
    name: 'Neon Pulse Frame',
    html: `<style>
  .outer {
    position: fixed;
    inset: 0;
    border-radius: 20%;
    border: 3px solid #38BDF8;
    box-shadow: inset 0 0 8px rgba(56,189,248,0.6), 0 0 8px rgba(56,189,248,0.75);
    animation: pulse 2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { border-color: #38BDF8; opacity: 1; }
    50% { border-color: #A855F7; opacity: 0.7; }
  }
</style>
<div class="outer"></div>`,
  },
  {
    name: 'VIP Corner Brackets',
    html: `<style>
  .c {
    position: fixed;
    width: 28%;
    height: 28%;
    border: 3px solid #FDE047;
    filter: drop-shadow(0 0 4px #CFA35B);
  }
  .tl { top: 0; left: 0; border-right: 0; border-bottom: 0; border-top-left-radius: 8px; }
  .tr { top: 0; right: 0; border-left: 0; border-bottom: 0; border-top-right-radius: 8px; }
  .bl { bottom: 0; left: 0; border-right: 0; border-top: 0; border-bottom-left-radius: 8px; }
  .br { bottom: 0; right: 0; border-left: 0; border-top: 0; border-bottom-right-radius: 8px; }
</style>
<div class="c tl"></div><div class="c tr"></div><div class="c bl"></div><div class="c br"></div>`,
  },
];

export const NOTIFICATION_HTML_EXAMPLES: { name: string; html: string }[] = [
  {
    name: 'Gold Banner',
    html: `<div style="padding:10px 12px;border-radius:10px;background:linear-gradient(135deg,rgba(207,163,91,.2),rgba(207,163,91,.05));border:1px solid rgba(207,163,91,.45);color:#FDE68A;">
  <strong style="color:#FFF3C4;">★ VIP Update</strong><br/>
  <span>Your request has been added to the vault. Check the Files section!</span>
</div>`,
  },
  {
    name: 'Success Card',
    html: `<div style="padding:10px 12px;border-radius:10px;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);color:#A7F3D0;">
  <strong>✓ Approved &amp; Live</strong><br/>
  <span>Thanks for the suggestion — it is now available for your account.</span>
</div>`,
  },
];

interface AvatarDisplayProps {
  src?: string;
  html?: string;
  frameHtml?: string;
  frameOnly?: boolean;
  name: string;
  color?: string;
  className?: string;
  textClassName?: string;
  roundedClass?: string;
}

export function AvatarDisplay({
  src,
  html,
  frameHtml,
  frameOnly = false,
  name,
  color = '#CFA35B',
  className = 'w-10 h-10',
  textClassName = 'text-xs',
  roundedClass = 'rounded-lg',
}: AvatarDisplayProps) {
  const trimmedHtml = (html || '').trim();
  const trimmedFrame = (frameHtml || '').trim();

  return (
    <div className={`${className} ${roundedClass} relative overflow-hidden shrink-0`}>
      {!frameOnly && (
        trimmedHtml ? (
          <iframe
            title={`${name} animated avatar`}
            sandbox=""
            srcDoc={buildAvatarSrcDoc(trimmedHtml, src || '')}
            className="w-full h-full border-0 pointer-events-none block bg-transparent"
            loading="lazy"
          />
        ) : (
          <div
            className={`w-full h-full flex items-center justify-center ${textClassName} font-semibold text-[#0B0D11] overflow-hidden`}
            style={{ backgroundColor: color }}
          >
            {src ? (
              <img src={src} alt={name} className="w-full h-full object-cover" />
            ) : (
              getInitials(name)
            )}
          </div>
        )
      )}

      {trimmedFrame && (
        <iframe
          title={`${name} outer frame`}
          sandbox=""
          srcDoc={buildAvatarSrcDoc(trimmedFrame, src || '')}
          className="absolute inset-0 w-full h-full border-0 pointer-events-none block bg-transparent"
          loading="lazy"
        />
      )}
    </div>
  );
}

interface SafeHtmlBoxProps {
  html: string;
  title?: string;
  className?: string;
}

export function SafeHtmlBox({ html, title = 'HTML content', className = 'min-h-[68px]' }: SafeHtmlBoxProps) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={buildSafeContentSrcDoc(html)}
      className={`w-full border-0 bg-transparent block rounded-lg ${className}`}
      loading="lazy"
    />
  );
}
