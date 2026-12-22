"""Draws the four account cards as small SVG files (viewBox 400x252)."""
import math, os, random
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cards')
os.makedirs(OUT, exist_ok=True)
f = lambda v: ('%.1f' % v).rstrip('0').rstrip('.')
VISA = 'M9.112 8.262L5.97 15.758H3.92L2.374 9.775c-.094-.368-.175-.503-.461-.658C1.447 8.864.677 8.627 0 8.479l.046-.217h3.3a.904.904 0 01.894.764l.817 4.338 2.018-5.102zm8.033 5.049c.008-1.979-2.736-2.088-2.717-2.972.006-.269.262-.555.822-.628a3.66 3.66 0 011.913.336l.34-1.59a5.207 5.207 0 00-1.814-.333c-1.917 0-3.266 1.02-3.278 2.479-.012 1.079.963 1.68 1.698 2.04.756.367 1.01.603 1.006.931-.005.504-.602.725-1.16.734-.975.015-1.54-.263-1.992-.473l-.351 1.642c.453.208 1.289.39 2.156.398 2.037 0 3.37-1.006 3.377-2.564m5.061 2.447H24l-1.565-7.496h-1.656a.883.883 0 00-.826.55l-2.909 6.946h2.036l.405-1.12h2.488zm-2.163-2.656l1.02-2.815.588 2.815zm-8.16-4.84l-1.603 7.496H8.34l1.605-7.496z'
FONT = '-apple-system,Helvetica Neue,Helvetica,Arial,sans-serif'


def visa(x, y, w):
    k = w / 24
    return f'<path fill="#fff" transform="translate({f(x)} {f(y - 8.26 * k)}) scale({k:.3f})" d="{VISA}"/>'


def nfc(x, y, h, c='#fff'):
    out = ''
    for i in range(4):
        r = h * (.2 + .13 * i)
        out += f'<path d="M{f(x + i * h * .19)} {f(y - r)}q{f(h * (.1 + .05 * i))} {f(r)} 0 {f(2 * r)}"/>'
    return f'<g fill="none" stroke="{c}" stroke-width="{f(h * .085)}" stroke-linecap="round">{out}</g>'


def chip(x, y, w, h, line='#33383c'):
    m = x + w / 2
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="5" fill="url(#ch)"/><g fill="none" stroke="{line}" stroke-width="1">'
            f'<path d="M{x} {f(y+h*.35)}h{f(w*.32)}M{x} {f(y+h*.67)}h{f(w*.32)}M{x+w} {f(y+h*.35)}h{f(-w*.32)}M{x+w} {f(y+h*.67)}h{f(-w*.32)}"/>'
            f'<path d="M{m} {y+1}c{f(w*.26)} {f(h*.16)} {f(w*.24)} {f(h*.8)} 0 {h-2}c{f(-w*.24)} {f(-h*.18)} {f(-w*.26)} {f(-h*.82)} 0 {-(h-2)}z"/></g>')


CHIP = '<linearGradient id="ch" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b9bbbd"/><stop offset=".3" stop-color="#f2f3f3"/><stop offset=".55" stop-color="#a9abae"/><stop offset=".8" stop-color="#e6e7e8"/><stop offset="1" stop-color="#9b9da0"/></linearGradient>'
SHINE = '<linearGradient id="sh" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>'


def save(name, defs, body):
    s = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 252" width="400" height="252"><defs>{defs}{SHINE}</defs>{body}<rect width="400" height="252" fill="url(#sh)"/></svg>'
    open(f'{OUT}/{name}.svg', 'w', encoding='utf8').write(s)
    print(name, len(s))


# ---------- Popular ----------
def popular():
    k = 1 / 3.1425
    defs = CHIP + ('<linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="-30" y1="20" x2="330" y2="330">'
        '<stop offset="0" stop-color="#0a8fd8"/><stop offset=".05" stop-color="#0aa0e4"/><stop offset=".2" stop-color="#0060b8"/><stop offset=".33" stop-color="#0238a0"/><stop offset=".4" stop-color="#0046a8"/>'
        '<stop offset=".5" stop-color="#00aeef"/><stop offset=".55" stop-color="#00a2e8"/><stop offset=".68" stop-color="#003ca2"/><stop offset=".76" stop-color="#0050b0"/><stop offset=".9" stop-color="#0068bf"/><stop offset="1" stop-color="#00a6ea"/></linearGradient>'
        '<linearGradient id="lg" x1="0" y1="1" x2="1" y2="0"><stop offset=".3" stop-color="#03246c"/><stop offset=".62" stop-color="#045a9c"/><stop offset="1" stop-color="#08d0dc"/></linearGradient>'
        '<radialGradient id="ld" cx=".65" cy=".3" r=".8"><stop offset="0" stop-color="#10c4d4"/><stop offset="1" stop-color="#03408c"/></radialGradient>')
    q = [(149, 24, 78, '#00b0f0', .95), (200, 74, 113, '#0238a0', .85), (97, 150, 141, '#4cc4ee', .8), (355, 78, 141, '#00baf0', 1), (465, 51, 57, '#0a86d2', .8),
         (0, 456, 50, '#bfe9fb', .9, 140), (106, 510, 74, '#0058b4', .8), (14, 562, 114, '#00aeea', .95), (160, 564, 58, '#00b8ea', 1),
         (818, 210, 127, '#0062b8', .85), (909, 300, 114, '#00aeee', 1), (795, 314, 45, '#00b6f2', 1), (1028, 421, 46, '#0a8ed8', .9), (1143, 33, 69, '#0a86d2', .9)]
    b = '<rect width="400" height="252" fill="url(#bg)"/>'
    for r in q:
        h = r[5] if len(r) > 5 else r[2]
        b += f'<rect x="{f(r[0]*k)}" y="{f(r[1]*k)}" width="{f(r[2]*k)}" height="{f(h*k)}" fill="{r[3]}" opacity="{r[4]}"/>'
    for x, y, w, c in [(323, 190, 61, '#5fd0f5'), (793, 183, 48, '#1fb4ee'), (1057, 379, 60, '#0238a0'), (-14, 645, 60, '#8fdcf8')]:
        b += f'<rect x="{f(x*k)}" y="{f(y*k)}" width="{f(w*k)}" height="{f(w*k)}" fill="none" stroke="{c}" stroke-width="1.3"/>'
    b += chip(48, 90, 50, 38) + nfc(107, 109, 32)
    # logo: white frame, rays around a disc, one ray reaching the middle
    cx, cy, R, r0 = 1074 * k, 172 * k, 25.2, 13.6
    b += '<rect x="309.500" y="23.500" width="64" height="64" fill="url(#lg)" stroke="#fff" stroke-width="2.4"/>'.replace('500"', '5"')
    b += f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{r0}" fill="url(#ld)"/>'
    n, d, a = 22, '', 4.0
    ws = [1.9 - 1.25 * (i / (n - 1)) for i in range(n)]      # wide below, thin towards the top right
    tot = sum(ws)
    for w in ws:
        st = w / tot * 356
        a0, a1 = math.radians(a), math.radians(a + st * .7)
        P = lambda rr, t: f'{f(cx + rr * math.cos(t))} {f(cy + rr * math.sin(t))}'
        d += f'M{P(r0, a0)}L{P(R, a0)}A{R} {R} 0 0 1 {P(R, a1)}L{P(r0, a1)}z'
        a += st
    b += f'<path fill="#fff" d="{d}M{f(cx)} {f(cy-.8)}L{f(cx+R)} {f(cy-.4)}V{f(cy+3)}L{f(cx+r0)} {f(cy+1.6)}z"/>'
    b += visa(303, 199, 79) + f'<text x="383" y="238" text-anchor="end" font-family="{FONT}" font-size="13" fill="#fff">Débito</text>'
    save('popular', defs, b)


# ---------- BHD ----------
def bhd():
    rnd = random.Random(7)
    fx, fy, S = 312, 118, 31.25
    tris = {}
    pal = ['#00693a', '#157a3c', '#2b8f43', '#37a548', '#4cb453', '#66c063', '#86cd7c', '#a5da98']

    def col(x, y, small):
        t = .5 + (x / 400 - .5) * .75 - (y / 252 - .5) * .5       # dark at the bottom left, bright at the top right
        t += rnd.uniform(-.24, .24)
        if rnd.random() < (.26 if small else .12): t = rnd.uniform(0, .12)
        if small and rnd.random() < .12: t = .9
        return pal[max(0, min(7, int(t * 8)))]

    def cell(x, y, s, lv):
        cx, cy = x + s / 2, y + s / 2
        dist = math.hypot(cx - fx, (cy - fy) * 1.05)
        if lv < 4 and dist < s * (2.6 if lv else 2.9):
            h = s / 2
            for i in (0, 1):
                for j in (0, 1): cell(x + i * h, y + j * h, h, lv + 1)
            return
        flip = (round(x / s) + round(y / s)) % 2
        A, B, C, D = (x, y), (x + s, y), (x + s, y + s), (x, y + s)
        for t in ([(A, B, C), (A, C, D)] if flip else [(A, B, D), (B, C, D)]):
            tris.setdefault(col(cx, cy, lv > 0), []).append(t)

    for i in range(13):
        for j in range(9): cell(i * S, j * S, S, 0)
    b = '<rect width="400" height="252" fill="#4cb453"/>'
    for c, L in tris.items():
        b += f'<path fill="{c}" d="' + ''.join('M' + 'L'.join(f'{f(px)} {f(py)}' for px, py in t) + 'z' for t in L) + '"/>'
    b += '<rect width="400" height="252" fill="url(#sd)"/>'
    b += '<path fill="#e6e9e9" d="M0 0H251L64.500 187L0 124z"/>'.replace('.500', '.5')
    for p, c in [('M0 0L62 0L0 62z', '#dfe3e3'), ('M62 0L125 62L187 0z', '#eef0f0'), ('M125 62L62 125L0 62L62 0z', '#e2e6e6'), ('M125 62L62 125L125 125z', '#dadfdf'), ('M62 125L64.5 187L0 124z', '#e9ecec')]:
        b += f'<path fill="{c}" opacity=".7" d="{p}"/>'
    b += '<path fill="#eceeee" d="M338 118L394 63V173z"/>'
    b += f'<text transform="translate(381 118) rotate(-90)" text-anchor="middle" font-family="{FONT}" font-size="9.500" fill="#41ad49">Débito</text>'.replace('.500', '.5')
    # logo: a rounded three-part swirl
    g = 'fill="#4fbf45"'
    b += ('<g transform="translate(38 37)"><path %s d="M-13 -17C-4 -20 6 -18 13 -10C18 -5 20 0 18 3C14 12 6 19 -5 19C-13 19 -17 14 -18 6C-20 -3 -19 -13 -13 -17z"/>'
          '<path fill="#eceeee" d="M5 -10L7 7L-13 6C-9 -2 -4 -7 5 -10z"/><g fill="none" stroke="#eceeee" stroke-width="1.6"><path d="M5 -10C1 -14 -5 -17 -12 -17"/><path d="M7 7C11 8 15 6 18 3"/><path d="M-13 6C-14 11 -13 15 -11 19"/></g></g>' % g)
    b += f'<text x="63" y="47" font-family="{FONT}" font-size="27" font-weight="800" letter-spacing="-.3" fill="#4fbf45">BHD</text>'
    b += chip(41, 85, 48, 43, '#6b7276') + nfc(354, 36, 32) + visa(299, 209, 87)
    save('bhd', CHIP + '<linearGradient id="sd" x1="1" y1="0" x2="0" y2="1"><stop offset=".5" stop-color="#0a3d1e" stop-opacity="0"/><stop offset="1" stop-color="#0a3d1e" stop-opacity=".38"/></linearGradient>', b)


# ---------- Cash: the Dominican flag, drawn like a banknote ----------
def cash():
    b = '<rect width="400" height="252" fill="#f4f1e8"/>'
    X, Y, w = 200, 126, 23
    b += f'<path fill="#0b3a86" d="M0 0H{X-w}V{Y-w}H0zM{X+w} {Y+w}H400V252H{X+w}z"/><path fill="#c8162b" d="M{X+w} 0H400V{Y-w}H{X+w}zM0 {Y+w}H{X-w}V252H0z"/>'
    # fine engraved waves over the whole note
    d = ''
    for i in range(-2, 30):
        y = i * 9.5
        d += f'M0 {f(y)}' + ''.join(f'q25 {f(-9 if n % 2 else 9)} 50 0' for n in range(8))
    b += f'<path d="{d}" fill="none" stroke="#fff" stroke-width=".7" opacity=".2"/>'
    # rosette
    d = ''
    for off in range(3):
        pts = []
        for i in range(0, 361, 3):
            t = math.radians(i); rr = 57 + 5 * math.sin(12 * t + off * 2.1)
            pts.append(f'{f(X + rr * math.cos(t))} {f(Y + rr * math.sin(t))}')
        d += 'M' + 'L'.join(pts) + 'z'
    b += f'<circle cx="{X}" cy="{Y}" r="59" fill="#f8f5ec"/><path d="{d}" fill="none" stroke="#0b3a86" stroke-width=".8" opacity=".75"/>'
    # laurel on the left, palm on the right, like the coat of arms
    for side, c in ((-1, '#1f7a43'), (1, '#2b8a4c')):
        b += f'<path d="M{X} {Y+43}Q{X+side*42} {Y+34} {X+side*40} {Y-20}" fill="none" stroke="{c}" stroke-width="1.6"/>'
        for i in range(9):
            t = i / 8.5
            x = X + side * (2 * (1 - t) * t * 42 + t * t * 40); y = Y + 43 * (1 - t) ** 2 + 2 * (1 - t) * t * 34 - 20 * t * t
            an = -90 + side * (70 - 62 * t)
            for s in (-1, 1):
                L = 11 if side < 0 else 13
                wd = 2.6 if side < 0 else 1.5
                b += f'<path transform="translate({f(x)} {f(y)}) rotate({f(an + s * (38 if side < 0 else 30))})" fill="{c}" d="M0 0Q{f(L/2)} {f(-wd)} {L} 0Q{f(L/2)} {f(wd)} 0 0z"/>'
    b += f'<text x="{X}" y="{Y+9}" text-anchor="middle" font-family="Georgia,Times New Roman,serif" font-size="27" font-weight="700" fill="#0b3a86">RD$</text>'
    b += f'<g font-family="Georgia,Times New Roman,serif" fill="#fff" font-weight="700"><text x="20" y="42" font-size="25">Efectivo</text><text x="380" y="231" text-anchor="end" font-size="14" letter-spacing=".4" font-weight="400">República Dominicana</text></g>'
    b += '<rect x="8" y="8" width="384" height="236" rx="11" fill="none" stroke="#fff" stroke-width="1" opacity=".55"/>'
    save('cash', '', b)


# ---------- IBKR: black and red ----------
def ibkr():
    defs = CHIP + ('<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b2d31"/><stop offset=".55" stop-color="#17181b"/><stop offset="1" stop-color="#0c0d0f"/></linearGradient>'
        '<linearGradient id="r1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ef2a35"/><stop offset="1" stop-color="#b00d1c"/></linearGradient>'
        '<linearGradient id="r2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e01424"/><stop offset="1" stop-color="#6d0611"/></linearGradient>'
        '<linearGradient id="ar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e01424" stop-opacity=".38"/><stop offset="1" stop-color="#e01424" stop-opacity="0"/></linearGradient>')
    b = '<rect width="400" height="252" fill="url(#bg)"/>'
    b += '<path d="' + ''.join(f'M0 {y}H400' for y in range(42, 252, 42)) + ''.join(f'M{x} 0V252' for x in range(50, 400, 50)) + '" stroke="#fff" stroke-width=".6" opacity=".06"/>'
    ys = [214, 206, 210, 192, 197, 176, 182, 160, 166, 142, 150, 124, 128, 102, 108, 84, 72]
    pts = [(i * 25, y) for i, y in enumerate(ys)]
    ln = 'L'.join(f'{x} {y}' for x, y in pts)
    b += f'<path d="M{ln}L400 252H0z" fill="url(#ar)"/><path d="M{ln}" fill="none" stroke="#ef2a35" stroke-width="2.4" stroke-linejoin="round"/>'
    # mark: tall red blade, its darker side and the dot
    b += '<g transform="translate(24 20)"><path fill="url(#r1)" d="M24 0V44L9 44C16 32 21 17 24 0z"/><path fill="url(#r2)" d="M24 6L38 44H24z"/><circle cx="6" cy="30" r="5" fill="#ef2a35"/></g>'
    b += f'<text x="72" y="52" font-family="{FONT}" font-size="22" fill="#fff" letter-spacing="-.3"><tspan font-weight="700">Interactive</tspan><tspan font-weight="300">Brokers</tspan></text>'
    b += chip(30, 98, 48, 38) + nfc(90, 117, 30)
    save('ibkr', defs, b)


popular(); bhd(); cash(); ibkr()
