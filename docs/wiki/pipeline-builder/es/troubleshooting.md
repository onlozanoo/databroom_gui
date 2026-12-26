# Problemas y soluciones

Busca aquí el mensaje que ves. Si un nodo falla, el mensaje entero está en la pestaña **Registro**, en el panel de abajo.

<a id="before"></a>

## Antes de ejecutar

| Qué ves | Qué pasa | Qué hacer |
|---|---|---|
| **Sin configurar** | Falta una conexión o un campo | Pulsa el aviso de problemas, en la barra: te lleva al nodo |
| La conexión no se hace | Esa entrada ya tiene una, o formaría un círculo | Quita la que hay, o cámbiala en **Entrada**, en el panel |
| Todavía no se conocen las columnas | Algo anterior no se puede calcular | Arregla antes el primer nodo con problemas |
| Un nombre no tiene valor | En una decisión o en un Assert, los nombres no son columnas | Elige de dónde sale en **De dónde salen sus valores** |
| El proyecto no tiene ese dataset | Se quitó o cambió de nombre | Elige otro en **Dataset**, en el panel del origen |

<a id="running"></a>

## Al ejecutar

| Qué ves | Qué pasa | Qué hacer |
|---|---|---|
| **Falló** | El paso no pudo con sus datos | Lee el motivo en el **Registro**. Suele ser una columna que falta o un tipo que no vale |
| **Bloqueado** | Falló algo anterior | Arregla el que dice **Falló**, no este |
| No se ha ejecutado: antes revisa su código | Lleva una función que no se escribió en este equipo | [Revísala](reuse.md#review) |
| La tabla no cumple sus reglas | Un Assert ha hecho su trabajo | Mira las filas en la pestaña **Reglas**. Corrige los datos o la regla |
| Un parámetro no tiene valor | No lo tiene el workflow, ni el proyecto, ni este equipo | Escríbelo en **Parámetros: 1**, en la barra |
| Un cruce falla por filas repetidas | `validate` pide una sola fila por clave y hay más | Quita los duplicados de la otra tabla, o cambia `validate` |
| El bucle no recorre nada | Su tabla llegó vacía | Mira el paso anterior al bucle |

<a id="results"></a>

## Con los resultados

| Qué ves | Qué pasa | Qué hacer |
|---|---|---|
| **Antiguo** | Algo cambió después de ejecutar | Pulsa **Ejecutar** |
| La vista previa no da lo mismo que la ejecución | Usa solo las primeras filas | Fíate de la que dice **Completo** |
| **Rama no elegida** | Una decisión eligió otra | Es normal. Está en [Decisiones](decisions.md#skipped) |
| Hay más filas que antes de un cruce | La otra tabla repite la clave | Pon `validate` en `m:1` |
| Una columna nueva está vacía | Las claves no coinciden, o una fórmula divide por cero | Compara las dos claves en la pestaña **Esquema** y en las filas |
| No se puede guardar | Falta una ejecución completa y actual | Pulsa **Ejecutar** y después **Guardar resultados…** |

<a id="slow"></a>

## Si va lento

- Pon el modo **Manual**, en el menú junto a **Ejecutar**.
- Baja la **Muestra: 1000**, en el panel de abajo.
- [Congela](running.md#freeze) el paso que más tarda.
- Prueba el [motor](running.md#engine) Polars.
- Quita pronto las columnas y las filas que no vas a usar.

<a id="saved"></a>

## Si temes haber perdido algo

- **Deshacer** vuelve atrás paso a paso, también lo que eliminaste.
- El workflow se guarda con el proyecto. Si la app se cerró sin guardar, al abrirlo de nuevo te ofrece recuperar los cambios.
- Tus archivos de datos nunca se modifican.
