shared extern int box;
shared extern int ready;

void main() {
    while (ready == 0) {
    }
    box = 7;
    stop();
}
