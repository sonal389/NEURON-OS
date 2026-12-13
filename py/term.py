"""A real terminal for the Terminal tab (Mac and Linux). terminal.mjs starts one of these per tab.

In, on stdin:   one letter, a 4-byte length, then the data.  i = typed text, r = "cols rows"
Out, on stdout: exactly what the shell prints.
When stdin closes, NeuroOS is gone, so the shell is told to hang up too.
"""
import fcntl, os, pty, select, signal, struct, sys, termios


def size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", max(2, min(rows, 500)), max(10, min(cols, 1000)), 0, 0))


def send(fd, data):
    while data:
        data = data[os.write(fd, data):]


def main():
    shell, cols, rows = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    pid, fd = pty.fork()
    if pid == 0:
        for s in (signal.SIGINT, signal.SIGQUIT, signal.SIGTERM, signal.SIGHUP, signal.SIGPIPE, signal.SIGTSTP):
            signal.signal(s, signal.SIG_DFL)
        size(0, cols, rows)
        os.execvp(shell, ["-" + os.path.basename(shell)])          # the dash makes it a login shell, so npm and the rest are found
    buf, typed, out = b"", b"", sys.stdout.fileno()
    while True:
        r, w, _ = select.select([fd, 0], [fd] if typed else [], [])
        if fd in w:
            try:
                typed = typed[os.write(fd, typed[:1024]):]
            except OSError:
                break
        if fd in r:
            try:
                d = os.read(fd, 65536)
            except OSError:
                d = b""
            if not d:
                break
            send(out, d)
        if 0 in r:
            d = os.read(0, 65536)
            if not d:
                try:
                    os.killpg(os.tcgetpgrp(fd), signal.SIGHUP)
                except OSError:
                    pass
                os.kill(pid, signal.SIGHUP)
                break
            buf += d
            while len(buf) >= 5:
                n = struct.unpack(">I", buf[1:5])[0]
                if len(buf) < 5 + n:
                    break
                kind, data, buf = buf[:1], buf[5:5 + n], buf[5 + n:]
                if kind == b"i":
                    typed += data
                elif kind == b"r":
                    try:
                        size(fd, *map(int, data.split()))
                    except (ValueError, OSError):
                        pass
    os.close(fd)
    _, status = os.waitpid(pid, 0)
    sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
