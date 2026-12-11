@echo off
cd /d "%~dp0"
if not exist "index.html" (
  echo index.html bulunamadi.
  echo Lutfen ZIP dosyasini once "ZIP'i cikart" ile acin.
  pause
  exit /b 1
)
start "" "%~dp0index.html"
