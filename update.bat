@echo off
cd /d "%~dp0"
node scripts\fetch-deals.mjs
start "" index.html
pause
