# GNOME con cuatro pantallas

El 19 de diciembre de 2026 se probó con Debian 13, GNOME Shell 48.7 sobre
Wayland y App Icons Taskbar 31.4 con la opción de panel en todos los monitores.

## Un botón por barra

En una sesión aislada de GNOME con dos monitores de 1366 × 768 y dos de
1920 × 1080, la versión 0.1.31 mostraba el medidor en una sola barra.
Con el cambio aparecieron cuatro botones, uno en cada barra. El menú de
cada botón se abrió en su monitor y quedó dentro de sus límites.

Para repetir la prueba, usá una sesión de prueba y comprobá lo siguiente.

1. Abrí cada menú. Al abrirlo tiene que llegar un pedido de actualización.
   Probá también abrir el tablero, alternar el detalle y actualizar a mano.
2. Desactivá y volvé a activar dos veces la opción de mostrar el panel en
   todos los monitores. Debe quedar un botón en cada barra visible, sin
   duplicados. Repetí con las extensiones habilitadas en el orden inverso.
3. En la caché de prueba dejá incompleto `estado.json`. Las barras conservan
   el dibujo anterior. Escribí doce estados válidos seguidos con descripciones
   distintas y comprobá que las cuatro muestren la última.
4. Desactivá Quartermaster durante una lectura. Deben desaparecer los botones
   y el archivo `extension-viva`. Al activarla vuelven los cuatro y el latido.

En el escritorio real se comparó la descripción accesible de cada botón
con el último dibujo antes y después de pedir una actualización. Coincidieron
los cuatro en ambas lecturas. Se probaron los menús en la sesión aislada.
Queda sin medir el comportamiento con otras extensiones de barra.

## El indicador seguía vivo aunque ya no dibujaba

Con AT-SPI 2.56.2 y libdbus 1.16.6 el proceso llegó a 1023 descriptores de
un límite de 1024. Había 1005 `pidfd` de procesos terminados. Un cliente
directo de accesibilidad que se conectó y salió dejó tres más en una
reproducción con el indicador recién iniciado.

Con `ATSPI_DISABLE_P2P=1` se hicieron 20 consultas de accesibilidad por el
bus compartido. El indicador conservó 17 descriptores y cero `pidfd`.
El [puente de AT-SPI](https://github.com/GNOME/at-spi2-core/blob/2.56.2/atk-adaptor/bridge.c#L852-L864)
consulta la variable cuando se le pide la conexión directa. Por eso se
mantiene durante la vida del indicador. Se comprobó que un cliente podía
leer el rol por el bus compartido y que el indicador ya no ofrecía una
dirección privada. Con la opción explícita en cero volvió a ofrecerla.
