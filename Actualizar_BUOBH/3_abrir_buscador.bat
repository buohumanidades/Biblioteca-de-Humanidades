@echo off
REM ============================================================
REM  Biblioteca de Humanidades - Buscador Web de Titulos
REM  Arranca el proxy local (permite consultar OPAC UniOvi, BNE,
REM  BnF, DNB y LoC sin bloqueos CORS) y abre 3_buscarenWEB.html.
REM ============================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where py >nul 2>&1
if %errorlevel%==0 (
    py -3 3_iniciar_buscador_web.py
    if errorlevel 1 pause
    goto :fin
)

where python >nul 2>&1
if %errorlevel%==0 (
    python 3_iniciar_buscador_web.py
    if errorlevel 1 pause
    goto :fin
)

where python3 >nul 2>&1
if %errorlevel%==0 (
    python3 3_iniciar_buscador_web.py
    if errorlevel 1 pause
    goto :fin
)

echo.
echo  [AVISO] No se ha encontrado Python instalado.
echo  Se abrira 3_buscarenWEB.html directamente en el navegador
echo  (podras usar OpenLibrary, Google Books, el indice local y la
echo   sustitucion en libros1..N.json; para consultar tambien OPAC
echo   UniOvi, BNE, BnF, DNB y LoC instala Python desde python.org).
echo.
start "" "%~dp03_buscarenWEB.html"
pause

:fin
endlocal
