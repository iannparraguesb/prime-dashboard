#!/usr/bin/env python3
"""
Actualiza solo el registro del setter (negocio_llamada) desde el sheet publicado.

Uso:
    python3 tools/setter_a_supabase.py

Descarga la pestaña "Llamadas" y reemplaza la tabla entera, igual que el paso
"Setter" de finanzas_a_supabase.py, pero sin tocar Meta Ads ni GoHighLevel.
Si la descarga falla, no borra nada.
"""
import sys

import finanzas_excel as fx
import finanzas_a_supabase as fa


def main():
    print("Setter…")
    if not fx.descargar_setter():
        print("  la descarga falló: no se toca el registro ya cargado")
        return 1
    setter = fx.leer_setter()
    fa.cargar_setter(setter)
    cierres = [s for s in setter if s["resultado"] == "Cerró"]
    print(f"  {len(setter)} llamadas · {len(cierres)} cierres · "
          f"USD {sum(s['monto'] or 0 for s in cierres):,.0f}")
    print("Listo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
