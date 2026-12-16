// dnlib_patch — .NET 卡密校验方法查找与强制返回 true
// 用法:
//   dotnet run -- list target.exe [关键词]          # 列出方法（找 CheckCard/Validate/Login 等）
//   dotnet run -- patch-true target.exe test.exe CheckCard
using dnlib.DotNet;
using dnlib.DotNet.Emit;

if (args.Length < 2)
{
    Console.WriteLine("用法:\n  dnlib_patch list <in.exe> [关键词]\n  dnlib_patch patch-true <in.exe> <out.exe> <方法名>");
    return;
}

string cmd = args[0];
var mod = ModuleDefMD.Load(args[1]);

if (cmd == "list")
{
    string? kw = args.Length > 2 ? args[2] : null;
    foreach (var type in mod.GetTypes())
        foreach (var m in type.Methods)
        {
            if (kw != null && !m.Name.String.Contains(kw, StringComparison.OrdinalIgnoreCase))
                continue;
            string ps = string.Join(", ", m.Parameters.Select(p => $"{p.Type} {p.Name}"));
            Console.WriteLine($"{type.FullName}::{m.Name}({ps}) -> {m.ReturnType}  [token 0x{m.MDToken.Raw:X8}]");
        }
    return;
}

if (cmd == "patch-true" && args.Length >= 4)
{
    bool any = false;
    foreach (var type in mod.GetTypes())
        foreach (var m in type.Methods)
        {
            if (!m.HasBody || m.Name.String != args[3])
                continue;
            m.Body = new CilBody();
            m.Body.Instructions.Add(Instruction.Create(OpCodes.Ldc_I4_1)); // true / 1
            m.Body.Instructions.Add(Instruction.Create(OpCodes.Ret));
            Console.WriteLine($"[+] patched {type.FullName}::{m.Name} -> return true");
            any = true;
        }
    if (!any)
    {
        Console.WriteLine($"[-] 没找到有方法体、名为 {args[3]} 的方法，先用 list 查准确名字");
        return;
    }
    if (mod.Assembly is not null)
        mod.Assembly.Name.PublicKey = null; // 去掉强名称签名，避免程序集校验
    mod.Write(args[2]);
    Console.WriteLine($"[+] 已写出 {args[2]}");
    return;
}

Console.WriteLine("未知命令");
