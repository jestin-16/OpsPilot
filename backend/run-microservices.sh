#!/bin/bash
set -euo pipefail

echo "Starting OpsPilot Microservices..."

# Trap SIGINT/SIGTERM and kill all background jobs
trap 'echo "Stopping all services..."; kill $(jobs -p) 2>/dev/null || true; exit' SIGINT SIGTERM

# Install parent POM and shared library first
echo "Installing parent POM and shared-lib..."
./mvnw install -N
./mvnw install -pl shared-lib

export MAVEN_OPTS="-Xmx192m -Djava.net.preferIPv4Stack=true -Dspring-boot.run.jvmArguments=-Djava.net.preferIPv4Stack=true"

if [ -f "../.env" ]; then
    echo "Loading environment variables from ../.env..."
    set -a
    # shellcheck disable=SC1091
    source "../.env"
    set +a
fi

# Start Core Service (8082)
echo "Starting Core Service on port 8082..."
./mvnw spring-boot:run -pl core-service &

# Start Observability Service (8083)
echo "Starting Observability Service on port 8083..."
./mvnw spring-boot:run -pl observability-service &

# Start Log Watcher Service (8084)
echo "Starting Log Watcher Service on port 8084..."
./mvnw spring-boot:run -pl log-watcher-service &

echo "All microservices are starting up! Press Ctrl+C to stop."
wait
