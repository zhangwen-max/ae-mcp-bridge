# After Effects MCP Bridge

通过本地 MCP 客户端创建 AE 合成、写入关键帧、保存工程并导出预览帧。通信使用标准输入输出，Node.js 负责请求排队，After Effects 执行原生 JSX。

![AE 测试合成导出帧](preview.jpg)

## 不启动 AE 的协议检查

```sh
node check.mjs
```

Node.js 22+，无需 npm 依赖。检查初始化握手和四个工具的发现流程。

## 接入本地客户端

Windows 与 After Effects 2026。检查 [程序路径](ae-control.mjs)，在支持 stdio 的客户端配置中替换下面的示例绝对路径。

```json
{
  "mcpServers": {
    "after-effects": {
      "command": "node",
      "args": ["C:/projects/ae-mcp-bridge/mcp-server.mjs"]
    }
  }
}
```

| 工具 | 动作 |
| --- | --- |
| `ae_get_status` | 检查当前工程、合成与未保存状态 |
| `ae_run_jsx` | 执行可信的 ExtendScript 脚本 |
| `ae_save_project` | 写入 AEP，默认拒绝覆盖 |
| `ae_export_frame` | 按合成名和时间导出 PNG |

使用空白测试工程运行 `node verify-bridge.mjs` 会真正启动或操作 AE，创建图层、工程和截图。结果在 `verification/`。预览来自原版在 AE 2026 上的本地验证。公开版将输出改到仓库内。

**信任边界**　JSX 具备本机脚本权限，只接入可信客户端并审查指令。请求超时后先检查工程状态，避免重复写入。`requests/` 可能包含本地路径和脚本，不要分享。
