"""Valida la Sheet con el modelo de datos y escribe un informe en Markdown.

No publica nada ni modifica el repositorio. No muestra datos personales:
el modelo descarta CONTACTO y el correo antes de generar el informe.
"""

from __future__ import annotations

import json
import os
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import modelo  # noqa: E402
from fuente_sheet import ErrorFuente, leer_valores  # noqa: E402


def informe(resultado: dict) -> str:
    fs, rech, av = resultado["features"], resultado["rechazadas"], resultado["avisos"]
    lineas = [
        "# Informe de validación de la Sheet",
        "",
        f"- Filas con datos: **{resultado['total_filas']}**",
        f"- Misiones publicables: **{len(fs)}**",
        f"- Filas rechazadas: **{len(rech)}**",
        f"- Avisos: **{len(av)}** en {len({a['fila'] for a in av})} filas",
        "",
        "## Rechazadas (no se publicarán)",
    ]
    lineas += [f"- Fila {r['fila']} · `{r['nombre']}` → {r['motivo']}" for r in rech] or ["- Ninguna"]
    lineas += ["", "## Avisos (se publican, conviene revisar)"]
    lineas += [f"- Fila {a['fila']} · `{a['nombre']}` → {a['aviso']}" for a in av] or ["- Ninguno"]
    lineas += ["", "## Valores distintos por campo (para listas desplegables del Form)"]
    for campo in ("departamento", "tipo_vuelo", "piloto", "dron", "sensor", "taxon"):
        cuenta = Counter(f["properties"][campo] or "(vacío)" for f in fs)
        lineas.append(f"- **{campo}** ({len(cuenta)}): " + " · ".join(f"{k} ({v})" for k, v in sorted(cuenta.items())))
    nulos = {c: sum(f["properties"][c] is None for f in fs) for c in ("altura_m", "gsd_cm_px", "n_imagenes", "ortomosaico_url")}
    lineas += ["", "## Campos numéricos vacíos", *[f"- {c}: {n} de {len(fs)}" for c, n in nulos.items()]]
    lineas += ["", "## Ejemplo de misión publicada", "```json",
               json.dumps(fs[0]["properties"] if fs else {}, ensure_ascii=False, indent=2), "```"]
    return "\n".join(lineas)


def main() -> int:
    try:
        valores = leer_valores()
    except ErrorFuente as e:
        print(f"ERROR: {e}")
        return 1
    texto = informe(modelo.procesar(valores))
    assert "@" not in texto, "El informe contiene un correo: abortado"
    print(texto)
    resumen = os.environ.get("GITHUB_STEP_SUMMARY")
    if resumen:
        Path(resumen).write_text(texto, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
