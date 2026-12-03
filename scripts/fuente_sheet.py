"""Lectura de la Google Sheet con la cuenta de servicio (secreto GCP_SA_KEY).

Variables de entorno:
- GCP_SA_KEY: JSON completo de la clave de la cuenta de servicio.
- SHEET_ID:   ID de la hoja de cálculo.
- SHEET_TAB:  (opcional) nombre de la pestaña. Por defecto, la primera.
"""

from __future__ import annotations

import json
import os
import time
from urllib.parse import quote

import requests
from google.auth.transport.requests import Request
from google.oauth2 import service_account

ALCANCE = ["https://www.googleapis.com/auth/spreadsheets.readonly"]
API = "https://sheets.googleapis.com/v4/spreadsheets"


class ErrorFuente(RuntimeError):
    """La Sheet no se ha podido leer. La Action debe fallar sin tocar los datos publicados."""


def _token() -> str:
    crudo = os.environ.get("GCP_SA_KEY", "").strip()
    if not crudo:
        raise ErrorFuente("Falta el secreto GCP_SA_KEY")
    try:
        info = json.loads(crudo)
    except json.JSONDecodeError as e:
        raise ErrorFuente("GCP_SA_KEY no es un JSON válido") from e
    cred = service_account.Credentials.from_service_account_info(info, scopes=ALCANCE)
    cred.refresh(Request())
    return cred.token


def _get(url: str, token: str, params: dict | None = None) -> dict:
    for intento in range(3):
        r = requests.get(url, headers={"Authorization": f"Bearer {token}"}, params=params, timeout=30)
        if r.status_code in (429, 500, 502, 503) and intento < 2:
            time.sleep(2 ** intento * 3)
            continue
        if r.status_code == 403:
            raise ErrorFuente("403: la cuenta de servicio no tiene acceso a la Sheet (¿sigue compartida?)")
        if r.status_code == 404:
            raise ErrorFuente("404: no existe la Sheet o la pestaña indicada")
        r.raise_for_status()
        return r.json()
    raise ErrorFuente("La API de Sheets no responde")


def leer_valores() -> list[list[str]]:
    sheet_id = os.environ.get("SHEET_ID", "").strip()
    if not sheet_id:
        raise ErrorFuente("Falta SHEET_ID")
    token = _token()
    pestana = os.environ.get("SHEET_TAB", "").strip()
    if not pestana:
        meta = _get(f"{API}/{sheet_id}", token, {"fields": "sheets.properties.title"})
        pestana = meta["sheets"][0]["properties"]["title"]
    rango = quote(f"'{pestana}'", safe="")
    datos = _get(f"{API}/{sheet_id}/values/{rango}", token,
                 {"valueRenderOption": "FORMATTED_VALUE", "dateTimeRenderOption": "FORMATTED_STRING"})
    valores = datos.get("values", [])
    if not valores:
        raise ErrorFuente(f"La pestaña '{pestana}' está vacía")
    return valores
