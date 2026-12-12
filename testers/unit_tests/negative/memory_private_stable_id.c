/*
Only a shared block has a program-level stable id. A private block cannot be
addressed by a shared pointer, so a stable id on it is a configuration error.
*/
/* MESSAGE: is private but has a stable id */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_MEMORY_CONFIGURATION */
// MEMORY: bank1=64:private:1
auto device message1;

void main() {
    print(1);
    printflush(message1);
}
