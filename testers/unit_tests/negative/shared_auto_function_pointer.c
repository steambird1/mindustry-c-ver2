/*
A function POINTER whose signature names a template struct with `auto`
members is still refused, even when the struct is marked `shared`. What
travels through the pointer is a line number, so the callee cannot know which
address-space variant the caller meant.
*/
/* MESSAGE: function pointer type */
/* MESSAGE: struct with 'auto' members */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct tmpl { auto int *p; };
typedef void (*cb)(shared struct tmpl);

void main() {
    cb f;
    (void)f;
}
