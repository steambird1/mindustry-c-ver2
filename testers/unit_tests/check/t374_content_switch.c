/*
`item_t` / `liquid_t` / `unit_t` / `block_t` are NUMBERS (the numeric shadow
of a content handle), so they are valid switch discriminants. A content
constant in a case label is converted to its id in exactly the same way as an
assignment to one of those types:

    block_t b;
    case @thorium_reactor:    // 81
    case @router:             // 50
    case (int)@conveyor:      // 41

`@thorium_reactor` is the underscored source spelling of mlog's
`@thorium-reactor`; the content table normalises it, so it is not "opaque".
*/
/* EXPECT: 1 2 3 0 10 11 19 20 21 29 30 31 39 1 1 2 0 */
auto device message1;

int classify_block(block_t b) {
    switch (b) {
        case @thorium_reactor: return 1;
        case @router: return 2;
        case (int)@conveyor: return 3;
        case @rtg_generator: return 4;
        default: return 0;
    }
}

int classify_item(item_t i) {
    switch (i) {
        case @copper: return 10;
        case @lead: return 11;
        default: return 19;
    }
}

int classify_liquid(liquid_t l) {
    switch (l) {
        case @water: return 20;
        case @oil: return 21;
        default: return 29;
    }
}

int classify_unit(unit_t u) {
    switch (u) {
        case @dagger: return 30;
        case @flare: return 31;
        default: return 39;
    }
}

/* `content_t` is a handle: the numeric switch needs the explicit cast. */
int classify_handle(content_t c) {
    switch ((int)c) {
        case @router: return 1;
        case @thorium_reactor: return 2;
        default: return 0;
    }
}

void main() {
    print(classify_block(@thorium_reactor));
    print(classify_block(@router));
    print(classify_block(@conveyor));
    print(classify_block(@duo));

    print(classify_item(@copper));
    print(classify_item(@lead));
    print(classify_item(@thorium));

    print(classify_liquid(@water));
    print(classify_liquid(@oil));
    print(classify_liquid(@cryofluid));

    print(classify_unit(@dagger));
    print(classify_unit(@flare));
    print(classify_unit(@nova));

    /* A runtime numeric id, not a compile-time content name. */
    block_t runtime = lookup("block", 81);
    print(classify_block(runtime));

    /* Handle -> int is the documented way to switch on `content_t`. */
    print(classify_handle(@router));
    print(classify_handle(@thorium_reactor));
    print(classify_handle(@copper));

    printflush(message1);
    stop();
}
