/**
 * Motor compartido de carga de catálogo y búsqueda secuencial en 4 niveles.
 */
(function (global) {
    'use strict';

    const cacheCatalogo = new Map();
    const cacheCaratulas = new Map();

    function sanitizarUrlCaratula(url) {
        const s = String(url || '').trim();
        if (!s) return '';
        if (/^https?:\/\//i.test(s)) return s;
        if (/^[a-zA-Z0-9._\/-]+$/.test(s) && !s.includes('..')) return s;
        return '';
    }

    function extraerApellidoClave(autor) {
        let a = String(autor || '').trim();
        if (!a) return '';
        a = a.replace(/\b\d{4}\s*-\s*(\d{4})?\b/g, ' ').replace(/\([^)]*\)/g, ' ');
        a = a.replace(/\b(ed\.?|eds\.?|dir\.?|coord\.?|comp\.?|tr\.?|trad\.?)\b/gi, ' ');
        a = a.replace(/\s+/g, ' ').replace(/^[ ,.;:\-]+|[ ,.;:\-]+$/g, '');
        if (!a) return '';
        let primer = a.includes(',') ? a.split(',')[0].trim() : a.split(/\s+/).slice(-1)[0];
        primer = primer.replace(/^(de la|de los|de las|de|del|van|von|di|da|du|le|la)\s+/i, '').trim();
        const limpio = String(primer)
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .trim();
        const toks = limpio.split(/\s+/).filter(w => w.length >= 3);
        return toks[0] || limpio.replace(/\s+/g, '');
    }

    function extraerAnioClave(fecha) {
        const m = String(fecha || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
        return m ? m[1] : '';
    }

    function normalizarTituloClave(titulo) {
        let t = String(titulo || '').trim();
        if (t.includes('/')) {
            const partes = t.split(/\s*\/\s*/);
            const antes = (partes[0] || '').trim();
            const despues = (partes[1] || '').trim();
            if (antes.length >= 12 && !/^\d{2,4}\b/.test(despues)) {
                t = antes;
            }
        }
        return t
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 60);
    }

    function generarClavesCaratula(titulo, autor, fecha) {
        const t = normalizarTituloClave(titulo);
        if (!t) return { conAnio: '', sinAnio: '' };
        const a = extraerApellidoClave(autor);
        const y = extraerAnioClave(fecha);
        return {
            conAnio: `${t}|${a}|${y}`,
            sinAnio: `${t}|${a}`
        };
    }

    function normalizarRegistroLibro(item) {
        const { limpiarTexto } = global.BUOUtils;
        let autor, titulo, fecha, signatura, ejemplares, caratula;
        if (Array.isArray(item)) {
            autor = String(item[0] || '').trim();
            titulo = String(item[1] || '').trim();
            fecha = String(item[2] || '').trim();
            signatura = String(item[3] || '').trim();
            ejemplares = Math.max(1, parseInt(item[4], 10) || 1);
            caratula = sanitizarUrlCaratula(item[5] || '');
        } else {
            autor = String(item.autor || item.Autor || item.AUTOR || '').trim();
            titulo = String(item.titulo || item.Titulo || item.TITULO || '').trim();
            fecha = String(item.fecha || item.Fecha || item.FECHA || '').trim();
            signatura = String(item.signatura || item.Signatura || item.SIGNATURA || '').trim();
            ejemplares = Math.max(1, parseInt(item.ejemplares || item.Ejemplares, 10) || 1);
            caratula = sanitizarUrlCaratula(item.caratula || item.Caratula || item.portada || item.Portada || '');
        }
        return {
            autor,
            titulo,
            fecha,
            signatura,
            ejemplares,
            caratula,
            _aNorm: limpiarTexto(autor),
            _tNorm: limpiarTexto(titulo),
            _sNorm: limpiarTexto(signatura)
        };
    }

    function agruparConEjemplares(lista) {
        const mapa = new Map();
        for (const item of lista) {
            const sigKey = String(item.signatura || '').trim().toUpperCase();
            const titKey = item._tNorm || String(item.titulo || '').trim().toLowerCase();
            const idUnico = sigKey + '|' + titKey;
            const cant = Math.max(1, parseInt(item.ejemplares, 10) || 1);
            if (!mapa.has(idUnico)) {
                mapa.set(idUnico, { ...item, ejemplares: cant });
            } else {
                const existente = mapa.get(idUnico);
                existente.ejemplares += cant;
                if (!existente.fecha && item.fecha) existente.fecha = item.fecha;
                if ((!existente.autor || existente.autor === 'Sin autor') && item.autor) existente.autor = item.autor;
                if (!existente.caratula && item.caratula) existente.caratula = item.caratula;
            }
        }
        return Array.from(mapa.values());
    }

    async function cargarMapaCaratulas(basePath = '') {
        if (cacheCaratulas.has(basePath)) return cacheCaratulas.get(basePath);

        const promesa = (async () => {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
            try {
                const res = await fetch(`${basePath}caratulas.json`, ctrl ? { signal: ctrl.signal } : undefined);
                if (timer) clearTimeout(timer);
                if (!res.ok) return null;
                const data = await res.json();
                const porObra = new Map();
                const porObraSinAnio = new Map();

                const registrar = (clave, url) => {
                    const limpia = sanitizarUrlCaratula(url);
                    if (!clave || !limpia) return;
                    porObra.set(clave, limpia);
                    const partes = clave.split('|');
                    if (partes.length >= 2) {
                        const kSinAnio = `${partes[0]}|${partes[1]}`;
                        if (!porObraSinAnio.has(kSinAnio)) {
                            porObraSinAnio.set(kSinAnio, limpia);
                        }
                    }
                };

                if (data && typeof data === 'object' && !Array.isArray(data)) {
                    const mapaBruto = (data.porObra && typeof data.porObra === 'object') ? data.porObra : data;
                    for (const [k, v] of Object.entries(mapaBruto)) {
                        if (typeof v === 'string') {
                            registrar(k, v);
                        } else if (v && typeof v === 'object' && typeof v.url === 'string') {
                            registrar(k, v.url);
                        }
                    }
                } else if (Array.isArray(data)) {
                    for (const item of data) {
                        if (!item || typeof item !== 'object') continue;
                        const url = item.caratula || item.url || item.portada || '';
                        if (!url) continue;
                        if (item.clave) {
                            registrar(item.clave, url);
                        } else if (item.titulo) {
                            const { conAnio } = generarClavesCaratula(item.titulo, item.autor || item.Autor || '', item.fecha || '');
                            registrar(conAnio, url);
                        }
                    }
                }

                return porObra.size > 0 ? { porObra, porObraSinAnio } : null;
            } catch (e) {
                return null;
            } finally {
                if (timer) clearTimeout(timer);
            }
        })();

        cacheCaratulas.set(basePath, promesa);
        return promesa;
    }

    function resolverCaratulaLibro(mapaCaratulas, libro) {
        if (!libro) return '';
        const directa = sanitizarUrlCaratula(libro.caratula || libro.portada || '');
        if (directa) return directa;
        if (!mapaCaratulas || !mapaCaratulas.porObra) return '';
        const { conAnio, sinAnio } = generarClavesCaratula(libro.titulo, libro.autor, libro.fecha);
        if (conAnio && mapaCaratulas.porObra.has(conAnio)) {
            return mapaCaratulas.porObra.get(conAnio);
        }
        if (sinAnio && mapaCaratulas.porObraSinAnio && mapaCaratulas.porObraSinAnio.has(sinAnio)) {
            return mapaCaratulas.porObraSinAnio.get(sinAnio);
        }
        return '';
    }

    async function cargarCatalogoLibros(basePath = '') {
        if (cacheCatalogo.has(basePath)) return cacheCatalogo.get(basePath);

        const promesa = (async () => {
            let rutas = ['libros1.json', 'libros2.json', 'libros3.json'];
            try {
                const manRes = await fetch(`${basePath}manifest.json`);
                if (manRes.ok) {
                    const manifest = await manRes.json();
                    if (Array.isArray(manifest.libros) && manifest.libros.length > 0) {
                        rutas = manifest.libros;
                    }
                }
            } catch (e) {}

            const respuestas = await Promise.all(
                rutas.map(ruta =>
                    fetch(`${basePath}${ruta}`)
                        .then(r => (r.ok ? r.json() : []))
                        .catch(() => [])
                )
            );

            const todos = [];
            for (const datos of respuestas) {
                let lista = [];
                if (Array.isArray(datos)) {
                    lista = datos;
                } else if (typeof datos === 'object' && datos !== null) {
                    const arrayProp = Object.values(datos).find(val => Array.isArray(val));
                    if (arrayProp) lista = arrayProp;
                }
                for (const item of lista) {
                    const reg = normalizarRegistroLibro(item);
                    if (!reg.signatura.toUpperCase().startsWith('EXP')) {
                        todos.push(reg);
                    }
                }
            }
            Object.defineProperty(todos, '_buoPreNormalizado', {
                value: true,
                enumerable: false
            });
            return todos;
        })();

        cacheCatalogo.set(basePath, promesa);
        return promesa;
    }

    function ejecutarAlgoritmoBusqueda(libros, textoIngresado) {
        const { STOP_WORDS, limpiarTexto } = global.BUOUtils;
        const textoLimpioBusqueda = String(textoIngresado || '').trim();
        if (!textoLimpioBusqueda || !Array.isArray(libros)) {
            return { tipo: 'vacio', resultados: [], total: 0 };
        }

        const esPreNormalizado = Boolean(libros._buoPreNormalizado === true);
        const librosNormalizados = esPreNormalizado
            ? libros
            : libros.map(item =>
                item && typeof item._tNorm === 'string' ? item : normalizarRegistroLibro(item)
            ).filter(item => !item.signatura.toUpperCase().startsWith('EXP'));

        const queryNorm = limpiarTexto(textoLimpioBusqueda);
        const palabrasQuery = queryNorm.split(/\s+/).filter(p => p.length > 0);
        const keywords = palabrasQuery.filter(p => !STOP_WORDS.has(p));

        let resultados = [];

        // 0. Búsqueda por Signatura (HG y resto de códigos de sala/depósito)
        const pareceSignatura = /^(HG|HR|HI|HT|HE|HMONT|HMSR|AC|F|H|L)\s*\d/i.test(textoLimpioBusqueda)
            || textoLimpioBusqueda.toUpperCase().startsWith('HG')
            || textoLimpioBusqueda.length <= 6;
        const resultadosSignatura = librosNormalizados.filter(libro => libro._sNorm.includes(queryNorm));
        if (resultadosSignatura.length > 0 && pareceSignatura) {
            const agrupadosSig = agruparConEjemplares(resultadosSignatura);
            agrupadosSig.sort((a, b) => a.titulo.localeCompare(b.titulo, 'es'));
            return {
                tipo: 'signatura',
                terminoUsado: textoLimpioBusqueda,
                resultados: agrupadosSig,
                total: agrupadosSig.length
            };
        }

        // NIVEL 1: Coincidencia de frase completa en Título
        resultados = librosNormalizados.filter(libro => libro._tNorm.includes(queryNorm));

        // NIVEL 2: Todas las palabras clave en Título (cualquier orden)
        if (resultados.length === 0 && keywords.length > 0) {
            resultados = librosNormalizados.filter(libro => keywords.every(kw => libro._tNorm.includes(kw)));
        }

        // NIVEL 3: Primera palabra en Autor y siguientes en Título
        if (resultados.length === 0 && keywords.length > 0) {
            const primeraPalabra = keywords[0];
            const resultadosAutor = librosNormalizados.filter(libro => libro._aNorm.includes(primeraPalabra));
            if (resultadosAutor.length > 0 && keywords.length > 1) {
                const palabrasTitulo = keywords.slice(1, 3);
                resultados = resultadosAutor.filter(libro => palabrasTitulo.every(kw => libro._tNorm.includes(kw)));
            } else {
                resultados = resultadosAutor;
            }
        }

        // NIVEL 4: Última palabra en Autor y dos primeras en Título
        if (resultados.length === 0 && keywords.length > 1) {
            const ultimaPalabra = keywords[keywords.length - 1];
            const dosPrimerasPalabras = keywords.slice(0, 2);
            const resultadosAutor = librosNormalizados.filter(libro => libro._aNorm.includes(ultimaPalabra));
            if (resultadosAutor.length > 0) {
                resultados = resultadosAutor.filter(libro => dosPrimerasPalabras.every(kw => libro._tNorm.includes(kw)));
            }
        }

        const resultadosUnicos = agruparConEjemplares(resultados);
        resultadosUnicos.sort((a, b) => a.titulo.localeCompare(b.titulo, 'es'));

        return {
            tipo: 'titulo_autor',
            terminoUsado: textoLimpioBusqueda,
            resultados: resultadosUnicos,
            total: resultadosUnicos.length
        };
    }

    global.BUOBuscador = {
        normalizarRegistroLibro,
        agruparConEjemplares,
        cargarCatalogoLibros,
        ejecutarAlgoritmoBusqueda,
        sanitizarUrlCaratula,
        generarClavesCaratula,
        cargarMapaCaratulas,
        resolverCaratulaLibro
    };
})(window);
