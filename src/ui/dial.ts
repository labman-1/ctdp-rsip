// 表盘只展示链长，刻度不代表目标值。背景按固定画幅绘制一次，不参与计时。
function dial(): string {
 let ticks='';
 for(let n=0;n<120;n++){
   const major=n%10===0, mid=n%5===0;
   ticks+=`<path transform="rotate(${n*3} 180 180)" d="M180 16v${major?15:mid?10:6}" stroke="${major?'#ebc991':mid?'#b39a75':'#8d816d'}" stroke-width="${major?1.8:1.2}" opacity="${major ? .96 : mid ? .85 : .65}"/>`;
 }
 return `<svg viewBox="0 0 360 360" aria-hidden="true">
 <defs><radialGradient id="metal"><stop stop-color="#1b1d1f"/><stop offset=".75" stop-color="#191b1d"/><stop offset="1" stop-color="#25231f"/></radialGradient>
 <linearGradient id="rim" x2=".3" y2="1"><stop stop-color="#ad9060"/><stop offset=".51" stop-color="#645945"/><stop offset="1" stop-color="#988159"/></linearGradient></defs>
 <circle cx="180" cy="180" r="174" fill="url(#metal)" stroke="url(#rim)" stroke-width=".85"/>
 <circle cx="180" cy="180" r="169" fill="none" stroke="#d2b682" opacity=".16"/>
 ${ticks}
 <circle cx="180" cy="180" r="142" fill="none" stroke="#c2a879" stroke-opacity=".25" stroke-width=".8"/>
 <path fill="#eaca94" d="M180 0l5 6-5 6-5-6z"/></svg>`;
}

export const dialFrame = dial();

let lines: HTMLCanvasElement | undefined;
export function addTerrain(hero: HTMLElement) {
  if (!lines) {
    lines = document.createElement('canvas');
    lines.width = 2400;
    lines.height = 860;
    lines.setAttribute('aria-hidden', 'true');
    const ctx = lines.getContext('2d');
    if (ctx) drawTerrain(ctx);
  }
  hero.prepend(lines);
}

function drawTerrain(ctx: CanvasRenderingContext2D) {
  const w = 1200, cy = 215;
  ctx.scale(2,2);
  for (const side of [0, 1]) {
    ctx.save();
    if (side) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    const length = w * .5;
    const gradient = ctx.createLinearGradient(0, 0, length, 0);
    gradient.addColorStop(0, '#c59b62');
    gradient.addColorStop(.48, '#b8925d');
    gradient.addColorStop(1, '#9e825900');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = .82;
    for (let layer = 0; layer < 3; layer++) {
      for (let n = 0; n < 42; n++) {
        const t = n / 41;
        ctx.beginPath();
        for (let x = 0; x <= length; x += 3) {
          const u = x / length, z = u + side * .18;
          const a = 54*Math.sin(6*z+layer*1.35+t*1.1) + 29*Math.cos(10*z-2.3*t+side*1.7) + 10*Math.sin(17*z+t*4+layer);
          const b = 27*Math.cos(9*z-1.2*t+layer) + 35*Math.sin(5*z+side*2+t);
          const y = cy + (layer-1)*38 + (a*(1-t)+b*t)*(1-u*.92) + (t-.47)*(130+54*Math.cos(6*z+layer)) + u*30 + (side ? 6 : -4);
          ctx.lineTo(x, y);
        }
        ctx.globalAlpha = (layer === 1 ? .38 : .185)*(1-t*.92);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
