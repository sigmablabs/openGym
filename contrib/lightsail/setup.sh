#!/bin/sh
# One-time setup of a fresh Lightsail Ubuntu 24.04 server for IronWill. Run as the ubuntu user:
#   sh setup.sh
# Installs Docker and cloudflared, adds swap (the frontend build needs more than 2 GB), turns on
# security updates, and closes every port but SSH (traffic arrives through the Cloudflare tunnel).
set -eu

sudo apt-get update
sudo apt-get -y upgrade
sudo apt-get -y install ca-certificates curl git ufw unattended-upgrades restic

# Docker (official repository)
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
# cloudflared (Cloudflare's repository)
sudo curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \
  | sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
sudo apt-get update
sudo apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin cloudflared
sudo usermod -aG docker "$USER"

# 2 GB swap
if [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# Firewall: SSH only. (Also close everything but 22 in the Lightsail console's Networking tab.)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw --force enable

sudo dpkg-reconfigure -f noninteractive unattended-upgrades
echo "Done. Log out and back in (docker group), then follow README.md step 4."
