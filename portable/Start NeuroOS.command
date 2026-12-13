#!/bin/bash
# Double-click to start NeuroOS on a Mac. If macOS stops it the first time: right-click it and choose Open.
cd "$(dirname "$0")" || exit 1
exec /bin/bash ./start-neuroos.sh "$@"
