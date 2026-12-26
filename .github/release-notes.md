## 0.3.7 · 局域网二进制上传 / Binary LAN uploads

修复了远程会话中单独拖入图片时的上传失败。上传分块从 64 KiB 增至 2 MiB，60 MiB 文件的分块确认从 960 次减少至 30 次。

Image-only drops now upload to the remote workspace. Increasing the chunk size from 64 KiB to 2 MiB reduces acknowledgements for a 60 MiB upload from 960 to 30.

两端都升级后，拖放和工具上传直接在加密连接中传输二进制分块，减少 Base64 带来的额外流量。拖放上传在等待确认时预读下一块，仍按顺序写入，不覆盖同名文件。

With both ends updated, drag-and-drop and tool uploads send encrypted binary chunks over LAN instead of Base64. Drag-and-drop prepares the next chunk while waiting for confirmation. Writes remain ordered and never overwrite existing files.

## 安装 / Install

`dsh-desktop-remote@0.3.7` · DSH `^0.3.0-rc.4`

请先更新客户端，再更新主机，并重启两端。旧客户端可能拒绝大分块；新版客户端连接旧主机时仍可使用原有上传方式。

Update the client first, then the Host, and restart both. Older clients may reject larger chunks. The new client retains the previous upload format with older Hosts.
