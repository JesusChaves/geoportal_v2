"""Genera los datos publicados del visor a partir de la Google Sheet.

Salida (carpeta data/):
- misiones.geojson  FeatureCollection con metadatos (lo carga el visor por fetch).
- misiones.js       El mismo contenido como variable global (funciona con file://).
- informe.json      Filas rechazadas y avisos, sin datos personales.

Solo escribe si los datos han cambiado (huella SHA-256 de las misiones), así la
Action no hace commits vacíos. Protecciones: no sobrescribe datos publicados si
la Sheet llega vacía o si desaparecen de golpe muchas misiones (salvo FORZAR=1).
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import modelo  # noqa: E402
import territorio
import zonas  # noqa: E402

RAIZ = Path(__file__).resolve().parents[1]
CARPETA = RAIZ / "data"
CAIDA_MAXIMA = 0.30  # fracción de misiones que puede desaparecer sin FORZAR


class Bloqueo(RuntimeError):
    """Los datos nuevos parecen erróneos: no se publican."""


def huella(features: list[dict], rechazadas: list | None = None, avisos: list | None = None) -> str:
    """Cambia si cambia cualquier misión publicada o el informe de rechazos y avisos."""
    contenido = {"features": features, "rechazadas": rechazadas or [], "avisos": avisos or []}
    texto = json.dumps(contenido, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


def anadir_territorio(features: list[dict]) -> None:
    """Añade municipio y provincia (según el centroide) justo después de «localidad»."""
    for f in features:
        lugar = territorio.localizar(*f["properties"]["centroide"])
        nuevas = {}
        for clave, valor in f["properties"].items():
            nuevas[clave] = valor
            if clave == "localidad":
                nuevas.update(lugar)
        f["properties"] = nuevas


def construir(resultado: dict, ahora: str) -> tuple[dict, dict]:
    fs = resultado["features"]
    geojson = {
        "type": "FeatureCollection",
        "metadata": {
            "titulo": "Misiones RPAS · Operador AMAYA",
            "contacto": modelo.CONTACTO_ENTREGABLES,
            "actualizado": ahora,
            "n_misiones": len(fs),
            "crs": "EPSG:4326",
            "huella": huella(fs, resultado["rechazadas"], resultado["avisos"]),
        },
        "features": fs,
    }
    informe = {
        "actualizado": ahora,
        "filas": resultado["total_filas"],
        "publicadas": len(fs),
        "rechazadas": resultado["rechazadas"],
        "avisos": resultado["avisos"],
    }
    return geojson, informe


def leer_publicado(carpeta: Path) -> dict | None:
    ruta = carpeta / "misiones.geojson"
    if not ruta.exists():
        return None
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def comprobar(resultado: dict, publicado: dict | None, forzar: bool) -> None:
    nuevas = len(resultado["features"])
    if resultado["total_filas"] == 0:
        raise Bloqueo("La Sheet no tiene filas: no se publica nada")
    if nuevas == 0:
        raise Bloqueo("Ninguna fila es válida: no se publica nada")
    if publicado and not forzar:
        antes = publicado.get("metadata", {}).get("n_misiones") or len(publicado.get("features", []))
        if antes and (antes - nuevas) / antes > CAIDA_MAXIMA:
            raise Bloqueo(f"Las misiones bajan de {antes} a {nuevas} (más del {CAIDA_MAXIMA:.0%}). "
                          "Revisa la Sheet o ejecuta la Action con «forzar»")


def escribir(carpeta: Path, geojson: dict, informe: dict) -> None:
    carpeta.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(geojson, ensure_ascii=False, indent=1)
    (carpeta / "misiones.geojson").write_text(texto + "\n", encoding="utf-8")
    compacto = json.dumps(geojson, ensure_ascii=False, separators=(",", ":"))
    # </ se escapa para que ningún texto de la Sheet pueda cerrar un <script>.
    compacto = compacto.replace("</", "<\\/")
    (carpeta / "misiones.js").write_text(
        "/* Generado automáticamente por scripts/generar.py. No editar a mano. */\n"
        f"window.MISIONES = {compacto};\n", encoding="utf-8")
    (carpeta / "informe.json").write_text(json.dumps(informe, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def actualizar(valores: list[list], carpeta: Path = CARPETA, forzar: bool = False,
               ahora: str | None = None) -> dict:
    """Devuelve {"cambiado": bool, "geojson", "informe"}. Lanza Bloqueo si no debe publicarse."""
    resultado = modelo.procesar(valores)
    anadir_territorio(resultado["features"])
    zonas.agrupar(resultado["features"])
    publicado = leer_publicado(carpeta)
    comprobar(resultado, publicado, forzar)
    ahora = ahora or datetime.now(modelo.ZONA).replace(microsecond=0).isoformat()
    geojson, informe = construir(resultado, ahora)
    anterior = (publicado or {}).get("metadata", {}).get("huella")
    if anterior == geojson["metadata"]["huella"] and not forzar:
        return {"cambiado": False, "geojson": publicado, "informe": informe}
    escribir(carpeta, geojson, informe)
    return {"cambiado": True, "geojson": geojson, "informe": informe}


def main() -> int:
    from fuente_sheet import ErrorFuente, leer_valores
    from informe_validacion import fuera_de_regex, informe as informe_md

    forzar = os.environ.get("FORZAR", "").lower() in ("1", "true", "si", "sí")
    try:
        valores = leer_valores()
        r = actualizar(valores, forzar=forzar)
    except (ErrorFuente, Bloqueo) as e:
        print(f"::error::{e}")
        return 1
    texto = informe_md(modelo.procesar(valores), fuera_de_regex(valores))
    estado = "Datos actualizados" if r["cambiado"] else "Sin cambios: no se escribe nada"
    texto = f"**{estado}** · {r['informe']['publicadas']} misiones publicadas\n\n" + texto
    for rech in r["informe"]["rechazadas"]:
        print(f"::warning::Fila {rech['fila']} rechazada ({rech['nombre']}): {rech['motivo']}")
    resumen = os.environ.get("GITHUB_STEP_SUMMARY")
    if resumen:
        Path(resumen).write_text(texto, encoding="utf-8")
    salida = os.environ.get("GITHUB_OUTPUT")
    if salida:
        with open(salida, "a", encoding="utf-8") as f:
            f.write(f"cambiado={'true' if r['cambiado'] else 'false'}\n")
            f.write(f"misiones={r['informe']['publicadas']}\n")
    print(estado)
    return 0


if __name__ == "__main__":
    sys.exit(main())
