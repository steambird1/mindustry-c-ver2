/*
Every configured block needs its own name: the generated link initializer and
the pointer helpers address blocks by name.
*/
/* MESSAGE: Duplicate memory block name 'bank1' */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_MEMORY_CONFIGURATION */
// MEMORY: bank1=64:private, bank1=64:shared
auto device message1;

void main() {
    print(1);
    printflush(message1);
}
