@echo off
REM ============================================================
REM  Biblioteca de Humanidades - Buscador de Caratulas (Web)
REM  Arranca el proxy local (permite consultar BNE, DNB, Apple
REM  Books, OPAC UniOvi, Open Library, Google Books y Crossref
REM  sin bloqueos CORS) y abre 6_buscar_caratulas.html.
REM ============================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where py >nul 2>&1
if %errorlevel%==0 (
    py -3 3_iniciar_buscador_web.py 8010 /6_buscar_caratulas.html
    if errorlevel 1 pause
    goto :fin
)

where python >nul 2>&1
if %errorlevel%==0 (
    python 3_iniciar_buscador_web.py 8010 /6_buscar_caratulas.html
    if errorlevel 1 pause
    goto :fin
)

where python3 >nul 2>&1
if %errorlevel%==0 (
    python3 3_iniciar_buscador_web.py 8010 /6_buscar_caratulas.html
    if errorlevel 1 pause
    goto :fin
)

echo.
echo  [AVISO] No se ha encontrado Python instalado.
echo  Se abrira 6_buscar_caratulas.html directamente en el navegador
echo  (podras usar OpenLibrary, Google Books, Crossref y guardar
echo   caratulas.json; para consultar tambien BNE, DNB, Apple Books
echo   y OPAC UniOvi instala Python desde python.org).
echo.
start "" "%~dp06_buscar_caratulas.html"
pause

:fin
endlocal
