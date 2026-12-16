/* EXPECT: router|42|1 */
// LIVE: ticks=5
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-PROCESSOR: block=world-processor x=5 y=5
// LIVE-LINK: proc1 message1
// STATE: wave 42
// FLAG: ready true
// TILE: 3 4 block router
#include "archon.js"
auto device message1;

void main() {
    arsetblock("block", @router, 3, 4, @sharded, 0);
    const content_t b = argetblock("block", 3, 4);
    print(b);
    print("|");
    arsetrule("wave", 42);
    arsetflag("ready", true);
    wait(0);
    print(@waveNumber);
    print("|");
    print(argetflag("ready"));
    printflush(message1);
    stop();
}
