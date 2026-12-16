/* EXPECT: 20 30 5 */
/* A pointer to an array keeps the array shape inside the pointer:
   `int (*a)[3]` is pointer -> array[3] -> int, not array[3] -> int. */
auto device message1;
void main() {
    int arr[3] = {10, 20, 30};
    int (*a)[3] = &arr;
    print((*a)[1]);
    print(a[0][2]);
    (*a)[0] = 5;
    print(arr[0]);
    printflush(message1);
    stop();
}
