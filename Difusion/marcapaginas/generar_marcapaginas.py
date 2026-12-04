# -*- coding: utf-8 -*-
"""
Generador de marcapáginas de la Biblioteca de Humanidades (BUO · Campus de El Milán).

Crea dos PDF en formato A4 a doble cara (2 páginas: anverso y reverso;
8 marcapáginas de 48 × 138 mm por hoja, centrados para que coincidan al imprimir
a doble cara con volteo por el borde largo):
  - marcapaginas_color.pdf  -> para impresora en color
  - marcapaginas_bn.pdf     -> para impresora en blanco y negro / fotocopiadora

Uso:  python generar_marcapaginas.py
Requisitos: Python 3 + Pillow (pip install pillow)
"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageEnhance, ImageFilter

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", ".."))
FOTO_SALA = os.path.join(RAIZ, "sala.png")
IMAGEN_REVERSO = os.path.join(AQUI, "reverso_original.png")

URL_CORTA = "cutt.ly/buobh"

# Matriz del código QR (versión 3, corrección de errores H = 30 %) que codifica
# "https://cutt.ly/buobh". Generada con el codificador QR de Kazuhiko Arase.
# Si cambia la dirección, regenera esta matriz con cualquier generador QR.
QR_MATRIZ = [
    "11111110010010101101101111111", "10000010001101011001001000001",
    "10111010111100010011001011101", "10111010110001011100001011101",
    "10111010000010110001001011101", "10000010001111111000101000001",
    "11111110101010101010101111111", "00000000011100001111000000000",
    "00011011001101011001000001100", "00001000011011001110000111010",
    "10111011100001001011111010100", "10010100110011010111100011001",
    "11111111100010111100011000010", "01010100001100111100001010101",
    "01110010011011111011100101001", "01011100111001101011110011100",
    "01111010011100011010100001001", "11000101010001010100000010100",
    "11000010111101101101100100101", "11001000111100101001111011110",
    "11011010100011100100111111101", "00000000111110101010100011100",
    "11111110111101101011101010110", "10000010010101000001100011001",
    "10111010110101001011111110001", "10111010111100011000000100010",
    "10111010001101001110110110111", "10000010000000100110001011101",
    "11111110001011011111111110000",
]

# ---------------------------------------------------------------- medidas
DPI = 300
MM = DPI / 25.4
A4 = (round(210 * MM), round(297 * MM))
COLS, FILAS = 4, 2
ANCHO_MM, ALTO_MM = 48, 138
W, H = round(ANCHO_MM * MM), round(ALTO_MM * MM)


def mm(v):
    return round(v * MM)


# ---------------------------------------------------------------- fuentes
def _fuente(candidatas, tam):
    rutas = [
        "/usr/share/fonts/truetype/liberation/", "/usr/share/fonts/truetype/dejavu/",
        "C:/Windows/Fonts/", "/Library/Fonts/", "/System/Library/Fonts/Supplemental/",
    ]
    for nombre in candidatas:
        for r in rutas:
            p = os.path.join(r, nombre)
            if os.path.exists(p):
                return ImageFont.truetype(p, tam)
    return ImageFont.load_default(tam)


SERIF_B = ["LiberationSerif-Bold.ttf", "timesbd.ttf", "georgiab.ttf", "DejaVuSerif-Bold.ttf"]
SERIF_I = ["LiberationSerif-Italic.ttf", "timesi.ttf", "georgiai.ttf", "DejaVuSerif.ttf"]
SANS = ["LiberationSans-Regular.ttf", "arial.ttf", "DejaVuSans.ttf"]
SANS_B = ["LiberationSans-Bold.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"]
MONO_B = ["DejaVuSansMono-Bold.ttf", "LiberationMono-Bold.ttf", "consolab.ttf", "courbd.ttf"]


def pt(p):  # puntos tipográficos -> píxeles a 300 ppp
    return round(p * DPI / 72)


# ---------------------------------------------------------------- paletas
PALETAS = {
    "color": dict(
        fondo="#FCFBF8", banda="#192E48", banda_txt="#FFFFFF", acento="#B88533",
        acento_claro="#E2B45C", tinta="#192E48", tinta_suave="#4F6278",
        caja_fondo="#F7F1E4", qr="#122338", linea_corte="#9AA5B1", foto="color",
    ),
    "bn": dict(
        fondo="#FFFFFF", banda="#FFFFFF", banda_txt="#000000", acento="#000000",
        acento_claro="#000000", tinta="#000000", tinta_suave="#333333",
        caja_fondo="#FFFFFF", qr="#000000", linea_corte="#888888", foto="bn",
    ),
}


def texto_centrado(d, y, txt, fuente, color, ancho=W, x0=0, espaciado=0):
    if espaciado:
        # espaciado entre letras (versalitas de cabecera)
        anchos = [d.textlength(c, font=fuente) for c in txt]
        total = sum(anchos) + espaciado * (len(txt) - 1)
        x = x0 + (ancho - total) / 2
        for c, a in zip(txt, anchos):
            d.text((x, y), c, font=fuente, fill=color)
            x += a + espaciado
        return
    tw = d.textlength(txt, font=fuente)
    d.text((x0 + (ancho - tw) / 2, y), txt, font=fuente, fill=color)


def ajustar(d, txt, candidatas, tam, max_ancho):
    f = _fuente(candidatas, tam)
    while d.textlength(txt, font=f) > max_ancho and tam > 8:
        tam -= 1
        f = _fuente(candidatas, tam)
    return f


def preparar_foto(modo, ancho, alto):
    im = Image.open(FOTO_SALA).convert("RGB")
    # recorte centrado con la proporción del hueco
    ratio = ancho / alto
    w, h = im.size
    cw = min(w, int(h * ratio))
    x = int((w - cw) * 0.42)  # algo desplazado a la izquierda: estanterías 12 y 14
    im = im.crop((x, 0, x + cw, h)).resize((ancho, alto), Image.LANCZOS)
    if modo == "bn":
        im = ImageOps.grayscale(im)
        im = ImageOps.autocontrast(im, cutoff=1)
        im = ImageEnhance.Contrast(im).enhance(1.15).convert("RGB")
    else:
        im = ImageEnhance.Color(im).enhance(1.08)
    return im


def dibujar_qr(lado_px, color):
    n = len(QR_MATRIZ)
    zona = 2  # margen blanco (módulos); el marco blanco de alrededor completa la zona tranquila
    total = n + 2 * zona
    mod = lado_px / total
    im = Image.new("RGB", (lado_px, lado_px), "white")
    d = ImageDraw.Draw(im)
    for r, fila in enumerate(QR_MATRIZ):
        for c, v in enumerate(fila):
            if v == "1":
                x0 = round((c + zona) * mod)
                y0 = round((r + zona) * mod)
                x1 = round((c + zona + 1) * mod)
                y1 = round((r + zona + 1) * mod)
                d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=color)
    return im


def marcapaginas(modo):
    P = PALETAS[modo]
    im = Image.new("RGB", (W, H), P["fondo"])
    d = ImageDraw.Draw(im)
    m = mm(3.5)  # margen interior lateral

    # ---- Cabecera
    y_band = mm(19)
    d.rectangle((0, 0, W, y_band), fill=P["banda"])
    texto_centrado(d, mm(3.2), "BIBLIOTECA DE", _fuente(SANS_B, pt(6)), P["acento_claro"], espaciado=mm(0.55))
    texto_centrado(d, mm(5.6), "Humanidades", ajustar(d, "Humanidades", SERIF_B, pt(19), W - 2 * m), P["banda_txt"])
    texto_centrado(d, mm(13.6), "Universidad de Oviedo · Campus de El Milán",
                   ajustar(d, "Universidad de Oviedo · Campus de El Milán", SANS, pt(5.6), W - 2 * m), P["banda_txt"])
    d.rectangle((0, y_band, W, y_band + mm(0.8)), fill=P["acento"])

    # ---- Fotografía de la sala
    y_foto, alto_foto = y_band + mm(0.8), mm(30)
    im.paste(preparar_foto(P["foto"], W, alto_foto), (0, y_foto))
    y = y_foto + alto_foto
    d.rectangle((0, y, W, y + mm(0.8)), fill=P["acento"])
    if modo == "bn":
        d.line((0, y_band, W, y_band), fill="#000000", width=mm(0.5))

    # ---- Mensaje
    y += mm(3.2)
    texto_centrado(d, y, "¿Dónde está tu libro?", ajustar(d, "¿Dónde está tu libro?", SERIF_B, pt(12.5), W - 2 * m), P["tinta"])
    y += mm(5.6)
    texto_centrado(d, y, "Encuéntralo en el plano de la sala",
                   ajustar(d, "Encuéntralo en el plano de la sala", SERIF_I, pt(8.2), W - 2 * m), P["tinta_suave"])
    y += mm(5.4)
    f_item = _fuente(SANS, pt(6.8))
    for item in ("Plano interactivo", "Bibliografía de tu grado", "Asistente bibliográfico"):
        f_it = ajustar(d, item, SANS, pt(6.8), W - 2 * m - mm(4)) if d.textlength(item, font=f_item) > W - 2 * m - mm(4) else f_item
        cx, cy = m + mm(1.2), y + mm(1.35)
        r = mm(0.75)
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=P["acento"])
        d.text((m + mm(3.4), y), item, font=f_it, fill=P["tinta"])
        y += mm(3.6)

    # ---- Fecha de devolución (3 recuadros: día, mes y año de 2 dígitos)
    y += mm(2.2)
    caja = (m - mm(0.5), y, W - m + mm(0.5), y + mm(18.5))
    d.rounded_rectangle(caja, radius=mm(2), fill=P["caja_fondo"], outline=P["acento"], width=mm(0.45))
    texto_centrado(d, y + mm(2), "FECHA DE DEVOLUCIÓN", _fuente(SANS_B, pt(6.4)), P["tinta"], espaciado=mm(0.25))
    # casillas  [   ] / [   ] / [   ]
    f_bar = _fuente(SANS_B, pt(13))
    yb = y + mm(6.2)
    hb = mm(7.4)
    ancho_cas = mm(9.8)
    sep = mm(3.8)
    total = 3 * ancho_cas + 2 * sep
    x = (W - total) / 2
    centros = []
    for gi in range(3):
        d.rounded_rectangle(
            (x, yb, x + ancho_cas, yb + hb),
            radius=mm(0.9),
            fill="white",
            outline=P["tinta_suave"],
            width=mm(0.3),
        )
        centros.append(x + ancho_cas / 2)
        x += ancho_cas
        if gi < 2:
            bb = d.textbbox((0, 0), "/", font=f_bar)
            tw, th = bb[2] - bb[0], bb[3] - bb[1]
            d.text((x + (sep - tw) / 2 - bb[0], yb + (hb - th) / 2 - bb[1]), "/", font=f_bar, fill=P["tinta"])
            x += sep
    f_lab = _fuente(SANS, pt(4.8))
    for etiqueta, cx in zip(("DÍA", "MES", "AÑO"), centros):
        d.text((cx - d.textlength(etiqueta, font=f_lab) / 2, yb + hb + mm(1.1)), etiqueta, font=f_lab, fill=P["tinta_suave"])
    y = caja[3]

    # ---- Código QR
    y += mm(2.6)
    lado = mm(22)
    qr = dibujar_qr(lado, P["qr"])
    xq = (W - lado) // 2
    d.rounded_rectangle((xq - mm(1), y - mm(1), xq + lado + mm(1), y + lado + mm(1)),
                        radius=mm(1.5), fill="white", outline=P["acento"], width=mm(0.35))
    im.paste(qr, (xq, y))
    y += lado + mm(1.6)
    texto_centrado(d, y, "Escanéame con el móvil", _fuente(SANS_B, pt(6.6)), P["tinta"])

    # ---- Pie: dirección corta para PC
    y_pie = H - mm(10.5)
    if modo == "color":
        d.rectangle((0, y_pie - mm(0.8), W, y_pie), fill=P["acento"])
        d.rectangle((0, y_pie, W, H), fill=P["banda"])
        c_txt, c_sub = "#FFFFFF", P["acento_claro"]
    else:
        d.line((m, y_pie, W - m, y_pie), fill="#000000", width=mm(0.35))
        c_txt, c_sub = "#000000", "#333333"
    texto_centrado(d, y_pie + mm(1.6), "DESDE EL ORDENADOR", _fuente(SANS_B, pt(5)), c_sub, espaciado=mm(0.35))
    texto_centrado(d, y_pie + mm(4.4), URL_CORTA, ajustar(d, URL_CORTA, MONO_B, pt(11), W - 2 * m), c_txt)
    return im


def reverso(modo):
    """Prepara el reverso a partir de reverso_original.png, retocado para color o B/N."""
    P = PALETAS[modo]
    src = Image.open(IMAGEN_REVERSO).convert("RGBA")
    base = Image.new("RGB", src.size, "white")
    base.paste(src, mask=src.split()[3])

    # 1. Limpieza de fondo casi blanco (artefactos de compresión) y conversión B/N
    #    que oscurece los tonos amarillos/naranjas del QR de Instagram para que siga
    #    siendo perfectamente escaneable en fotocopiadora o impresora monocromo.
    pix = base.load()
    bw, bh = base.size
    for y in range(bh):
        for x in range(bw):
            r, g, b = pix[x, y]
            if r >= 244 and g >= 244 and b >= 244:
                pix[x, y] = (255, 255, 255)
            elif modo == "bn":
                lum = 0.299 * r + 0.587 * g + 0.114 * b
                mn = min(r, g, b)
                # Oscurece píxeles muy saturados (amarillo/naranja/rojo del QR)
                # y mantiene limpios los tonos neutros del escudo y el texto.
                v = round(0.35 * lum + 0.65 * mn)
                if v < 195:
                    v = max(0, round(v * 0.78))
                pix[x, y] = (v, v, v)

    # 2. Encaje centrado con margen de seguridad para impresión a doble cara
    mx, my = mm(3.2), mm(5.5)
    max_w, max_h = W - 2 * mx, H - 2 * my
    escala = min(max_w / bw, max_h / bh)
    nw, nh = round(bw * escala), round(bh * escala)
    art = base.resize((nw, nh), Image.LANCZOS)

    # 3. Nitidez y contraste suaves tras el escalado a 300 ppp
    art = art.filter(ImageFilter.UnsharpMask(radius=1.2, percent=135, threshold=3))
    if modo == "color":
        art = ImageEnhance.Contrast(art).enhance(1.08)
        art = ImageEnhance.Color(art).enhance(1.10)
    else:
        art = ImageEnhance.Contrast(art).enhance(1.18)

    # 4. Lienzo blanco (sin sangrado oscuro en bordes para absorber ±1-2 mm de dúplex)
    #    con filetes discretos arriba y abajo a juego con el anverso.
    im = Image.new("RGB", (W, H), "white")
    im.paste(art, ((W - nw) // 2, (H - nh) // 2))
    d = ImageDraw.Draw(im)
    fx = mm(5)
    fy = mm(3.2)
    grosor_f = max(1, mm(0.45))
    d.line((fx, fy, W - fx, fy), fill=P["acento"], width=grosor_f)
    d.line((fx, H - fy, W - fx, H - fy), fill=P["acento"], width=grosor_f)
    return im


def hoja(modo, cara="anverso"):
    """Monta una hoja A4 centrada con 8 marcapáginas (anverso o reverso).

    Al estar la cuadrícula 4×2 centrada exacta y simétricamente en el A4, al imprimir
    a doble cara (voltear por el borde largo) cada reverso coincide 1:1 con su anverso.
    """
    P = PALETAS[modo]
    pagina = Image.new("RGB", A4, "white")
    d = ImageDraw.Draw(pagina)
    mp = marcapaginas(modo) if cara == "anverso" else reverso(modo)
    x0 = (A4[0] - COLS * W) // 2
    y0 = (A4[1] - FILAS * H) // 2
    for f in range(FILAS):
        for c in range(COLS):
            pagina.paste(mp, (x0 + c * W, y0 + f * H))

    col = P["linea_corte"]
    grosor = max(1, mm(0.15))
    xs = [x0 + c * W for c in range(COLS + 1)]
    ys = [y0 + f * H for f in range(FILAS + 1)]

    def discontinua(p0, p1):
        (xa, ya), (xb, yb) = p0, p1
        largo = max(abs(xb - xa), abs(yb - ya))
        trazo, hueco = mm(2), mm(1.5)
        pos = 0
        while pos < largo:
            fin = min(pos + trazo, largo)
            if xa == xb:
                d.line((xa, ya + pos, xa, ya + fin), fill=col, width=grosor)
            else:
                d.line((xa + pos, ya, xa + fin, ya), fill=col, width=grosor)
            pos += trazo + hueco

    # En el anverso dibujamos las líneas discontinuas completas + marcas exteriores;
    # en el reverso solo las marcas exteriores (evita trazos sueltos si el dúplex
    # se desplaza 1 mm, ya que el recorte se hace mirando el anverso).
    for x in xs:
        if cara == "anverso":
            discontinua((x, ys[0]), (x, ys[-1]))
        d.line((x, ys[0] - mm(6), x, ys[0] - mm(1.5)), fill="#000000", width=grosor)
        d.line((x, ys[-1] + mm(1.5), x, ys[-1] + mm(6)), fill="#000000", width=grosor)
    for y in ys:
        if cara == "anverso":
            discontinua((xs[0], y), (xs[-1], y))
        d.line((xs[0] - mm(6), y, xs[0] - mm(1.5), y), fill="#000000", width=grosor)
        d.line((xs[-1] + mm(1.5), y, xs[-1] + mm(6), y), fill="#000000", width=grosor)

    if cara == "anverso":
        nota = "Anverso · Recorta por las líneas discontinuas · 8 marcapáginas (48 × 138 mm) · Doble cara (borde largo) al 100 %"
    else:
        nota = "Reverso · Imprimir a doble cara (voltear por el borde largo) al 100 % (tamaño real) · Recortar por el anverso"
    f = _fuente(SANS, pt(6.2))
    texto_centrado(d, ys[-1] + mm(7.5), nota, f, "#777777", ancho=A4[0])
    return pagina, mp


if __name__ == "__main__":
    for modo, nombre in (("color", "marcapaginas_color"), ("bn", "marcapaginas_bn")):
        pag_anverso, _ = hoja(modo, "anverso")
        pag_reverso, _ = hoja(modo, "reverso")
        pag_anverso.save(
            os.path.join(AQUI, nombre + ".pdf"),
            "PDF",
            resolution=DPI,
            save_all=True,
            append_images=[pag_reverso],
        )
        pag_anverso.save(os.path.join(AQUI, nombre + "_anverso.png"), "PNG", dpi=(DPI, DPI))
        pag_reverso.save(os.path.join(AQUI, nombre + "_reverso.png"), "PNG", dpi=(DPI, DPI))
        print("Creado:", nombre + ".pdf (2 páginas: anverso + reverso)")
