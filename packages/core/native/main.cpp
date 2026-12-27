#include <cstddef>
#include <cstdio>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
#include "search.hpp"

static bool readBlock(void *data, size_t size) {
  return fread(data, 1, size, stdin) == size;
}

int main() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  double exploration;
  if (!readBlock(&exploration, sizeof(exploration))) return 1;
  initialize();
  constexpr size_t header = offsetof(Request, marks);
  while (readBlock(&request, header)) {
    if (!request.valid() || !readBlock(request.marks, request.size() * request.size() * sizeof(int))) return 2;
    if (run(exploration, 0, 0, false) != 1) return 3;
    if (request.job != Label && request.job != Policy) reply.count = 0;
    const size_t bytes = offsetof(Reply, children) + reply.count * sizeof(reply.children[0]);
    if (fwrite(&reply, 1, bytes, stdout) != bytes || fflush(stdout)) return 4;
  }
}
