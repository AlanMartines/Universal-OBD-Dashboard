// Caixa de proteção da placa da escuta CAN (Uno Vivace).
// Gerado por caixa.py (pela gerar_3d.py): não edite à mão; as medidas ficam no começo de caixa.py.
// F5 mostra a base e a tampa montadas; mude "mostrar" para "base" ou "tampa" e exporte o STL (F6, depois F7).
// Coordenadas em mm: x para a direita, y para cima (o lado do ESP32), z para cima.

mostrar = "montada";   // "montada", "base", "tampa" (virada para imprimir) ou "explodida"
$fn = 64;

module base() union() {
    translate([-4.5, -82.5, -7.5]) cube([75.000, 86.500, 2.000]);
    translate([68.5, -0.75, -5.5]) cube([2.000, 4.750, 35.500]);
    translate([68.5, -10.25, -5.5]) cube([2.000, 9.500, 15.750]);
    translate([68.5, -10.25, 29.25]) cube([2.000, 9.500, 0.750]);
    translate([68.5, -14.53, -5.5]) cube([2.000, 4.280, 35.500]);
    translate([68.5, -27.53, -5.5]) cube([2.000, 13.000, 16.200]);
    translate([68.5, -27.53, 20]) cube([2.000, 13.000, 10.000]);
    translate([68.5, -71.5, -5.5]) cube([2.000, 43.970, 35.500]);
    translate([68.5, -80.5, -5.5]) cube([2.000, 9.000, 13.250]);
    translate([68.5, -80.5, 16.75]) cube([2.000, 9.000, 13.250]);
    translate([68.5, -82.5, -5.5]) cube([2.000, 2.000, 35.500]);
    translate([68.5, -5.5, 15]) rotate([0, 90, 0]) difference() { translate([-4.75, -4.75, 0]) cube([9.5, 9.5, 2.000]); translate([0, 0, -0.01]) cylinder(r = 2.75, h = 2.020); }
    translate([68.5, -5.5, 24.5]) rotate([0, 90, 0]) difference() { translate([-4.75, -4.75, 0]) cube([9.5, 9.5, 2.000]); translate([0, 0, -0.01]) cylinder(r = 2.75, h = 2.020); }
    translate([68.5, -76, 12.25]) rotate([0, 90, 0]) difference() { translate([-4.5, -4.5, 0]) cube([9, 9, 2.000]); translate([0, 0, -0.01]) cylinder(r = 2.5, h = 2.020); }
    translate([-4.5, -82.5, -5.5]) cube([2.000, 86.500, 35.500]);
    translate([-2.5, 2, -5.5]) cube([71.000, 2.000, 35.500]);
    translate([-2.5, -82.5, -5.5]) cube([71.000, 2.000, 35.500]);
    translate([-7, 6.5, -7.5]) cylinder(r = 4, h = 25.500);
    translate([-7, 6.5, 18]) difference() { cylinder(r = 4, h = 12.000); translate([0, 0, -0.01]) cylinder(r = 1.3, h = 12.020); }
    translate([73, 6.5, -7.5]) cylinder(r = 4, h = 25.500);
    translate([73, 6.5, 18]) difference() { cylinder(r = 4, h = 12.000); translate([0, 0, -0.01]) cylinder(r = 1.3, h = 12.020); }
    translate([-7, -85, -7.5]) cylinder(r = 4, h = 25.500);
    translate([-7, -85, 18]) difference() { cylinder(r = 4, h = 12.000); translate([0, 0, -0.01]) cylinder(r = 1.3, h = 12.020); }
    translate([73, -85, -7.5]) cylinder(r = 4, h = 25.500);
    translate([73, -85, 18]) difference() { cylinder(r = 4, h = 12.000); translate([0, 0, -0.01]) cylinder(r = 1.3, h = 12.020); }
    translate([-11.5, -39.25, -7.5]) difference() { translate([-5, -8, 0]) cube([10, 16, 3.000]); translate([0, 0, -0.01]) cylinder(r = 2.25, h = 3.020); }
    translate([-6.5, -47.25, -7.5]) cube([2.500, 16.000, 3.000]);
    translate([-18, -47.25, -7.5]) cube([1.500, 16.000, 3.000]);
    translate([-23, -47.25, -7.5]) cube([2.800, 16.000, 3.000]);
    translate([-20.2, -36.55, -7.5]) cube([2.200, 5.300, 3.000]);
    translate([-20.2, -47.25, -7.5]) cube([2.200, 5.300, 3.000]);
    translate([77.5, -39.25, -7.5]) difference() { translate([-5, -8, 0]) cube([10, 16, 3.000]); translate([0, 0, -0.01]) cylinder(r = 2.25, h = 3.020); }
    translate([70, -47.25, -7.5]) cube([2.500, 16.000, 3.000]);
    translate([82.5, -47.25, -7.5]) cube([1.500, 16.000, 3.000]);
    translate([86.2, -47.25, -7.5]) cube([2.800, 16.000, 3.000]);
    translate([84, -36.55, -7.5]) cube([2.200, 5.300, 3.000]);
    translate([84, -47.25, -7.5]) cube([2.200, 5.300, 3.000]);
    translate([0, -3.5, -5.5]) cube([3.500, 3.500, 5.500]);
    translate([-1.5, -2.4, -5.5]) cube([1.200, 3.900, 7.900]);
    translate([-1.5, 0.3, -5.5]) cube([3.900, 1.200, 7.900]);
    translate([46.5, -3.5, -5.5]) cube([3.500, 3.500, 5.500]);
    translate([50.3, -2.4, -5.5]) cube([1.200, 3.900, 7.900]);
    translate([47.6, 0.3, -5.5]) cube([3.900, 1.200, 7.900]);
    translate([0, -70, -5.5]) cube([3.500, 3.500, 5.500]);
    translate([-1.5, -71.5, -5.5]) cube([1.200, 3.900, 7.900]);
    translate([-1.5, -71.5, -5.5]) cube([3.900, 1.200, 7.900]);
    translate([46.5, -70, -5.5]) cube([3.500, 3.500, 5.500]);
    translate([50.3, -71.5, -5.5]) cube([1.200, 3.900, 7.900]);
    translate([47.6, -71.5, -5.5]) cube([3.900, 1.200, 7.900]);
}

module tampa_montada() union() {
    translate([-4.5, -82.5, 30]) cube([75.000, 86.500, 2.000]);
    translate([-7, 6.5, 30]) difference() { cylinder(r = 4, h = 2.000); translate([0, 0, -0.01]) cylinder(r = 1.7, h = 2.020); }
    translate([73, 6.5, 30]) difference() { cylinder(r = 4, h = 2.000); translate([0, 0, -0.01]) cylinder(r = 1.7, h = 2.020); }
    translate([-7, -85, 30]) difference() { cylinder(r = 4, h = 2.000); translate([0, 0, -0.01]) cylinder(r = 1.7, h = 2.020); }
    translate([73, -85, 30]) difference() { cylinder(r = 4, h = 2.000); translate([0, 0, -0.01]) cylinder(r = 1.7, h = 2.020); }
    translate([67, -13.53, 28]) cube([1.200, 15.230, 2.000]);
    translate([67, -80.2, 28]) cube([1.200, 51.670, 2.000]);
    translate([-2.2, -80.2, 28]) cube([1.200, 81.900, 2.000]);
    translate([-1, 0.5, 28]) cube([68.000, 1.200, 2.000]);
    translate([-1, -80.2, 28]) cube([68.000, 1.200, 2.000]);
    translate([36.5, -2.3, 25]) difference() { cylinder(r = 3.6, h = 5.000); translate([0, 0, -0.01]) cylinder(r = 2.6, h = 5.020); }
    translate([2, -2, 1.9]) cylinder(r = 1.5, h = 28.100);
    translate([48, -2, 1.9]) cylinder(r = 1.5, h = 28.100);
    translate([48.8, -68.8, 1.9]) cylinder(r = 1.2, h = 28.100);
    translate([10.57, -66.21, 16]) cube([6.000, 4.000, 14.000]);
}

module tampa_para_imprimir() translate([0, 0, 32]) rotate([180, 0, 0]) tampa_montada();

if (mostrar == "base") base();
else if (mostrar == "tampa") tampa_para_imprimir();
else if (mostrar == "explodida") { color("#5f6b75") base(); color("#8a96a0", 0.9) translate([0, 0, 40]) tampa_montada(); }
else { color("#5f6b75") base(); color("#8a96a0", 0.6) tampa_montada(); }
