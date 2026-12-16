// LIVE: ticks=4 graphics=true
// LIVE-DEVICE: name=display1 block=logic-display x=18 y=18
// LIVE-LINK: proc1 display1
// DISPLAY: display1 count 3
// DISPLAY: display1 types 0,1,4
// DISPLAY: display1 command 1 x 255
// DISPLAY: display1 command 2 p1 40
// DISPLAY: display1 command 2 p2 40
auto device display1;

void main() {
    draw("clear", 0, 0, 0);
    draw("color", 255, 0, 0, 255);
    draw("line", 0, 0, 40, 40);
    drawflush(display1);
    stop();
}
