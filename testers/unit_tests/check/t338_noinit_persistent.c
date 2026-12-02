/* EXPECT: 7 */
/*
A persistent noinit object keeps its storage but is never initialized, so no
lifetime tag is needed either. Writing the tag would be a write for an
initialization that does not exist.
*/
/* EMIT-NOT: _static_tag */
auto device message1;

persistent int state = noinit;

void main() {
    state = 7;
    print(state);
    printflush(message1);
    stop();
}
