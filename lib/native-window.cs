using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Automation;

namespace FrontEditor
{
    public static class NativeWindow
    {
        private const int MaxWindowCount = 100;
        private const int MaxElements = 260;
        private const int MaxVisitedElements = 600;
        private const int MaxPreviewDimension = 1800;
        private const long MaxNativePixels = 24000000;
        private const uint RenderFullContent = 2;
        private const uint RootAncestor = 2;
        private const int DwmCloaked = 14;
        private const int WindowStyleIndex = -16;
        private const int EditPasswordStyle = 0x20;
        private static readonly Color EmptyCaptureColor = Color.FromArgb(17, 29, 43);
        private static readonly Regex Whitespace = new Regex(@"\s+");

        private delegate bool EnumWindowsProc(IntPtr window, IntPtr extra);

        [StructLayout(LayoutKind.Sequential)]
        private struct WindowRect
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;

            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extra);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr window);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr window, StringBuilder text, int length);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
        private static extern int GetWindowLong(IntPtr window, int index);

        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr window, uint flags);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr window, out WindowRect rect);

        [DllImport("user32.dll")]
        private static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);

        [DllImport("user32.dll")]
        private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, uint size);

        public sealed class WindowInfo
        {
            public string id { get; set; }
            public string title { get; set; }
            public string processName { get; set; }
            public int processId { get; set; }
            public long? processStartTime { get; set; }
        }

        public sealed class ElementRect
        {
            public int x { get; set; }
            public int y { get; set; }
            public int width { get; set; }
            public int height { get; set; }
        }

        public sealed class ElementInfo
        {
            public string type { get { return "element"; } }
            public string tag { get; set; }
            public string label { get; set; }
            public string text { get; set; }
            public string selector { get; set; }
            public string automationId { get; set; }
            public string className { get; set; }
            public string frameworkId { get; set; }
            public string controlType { get; set; }
            public ElementRect rect { get; set; }
            public int depth { get; set; }
            public string parentSelector { get; set; }
        }

        private sealed class Inspection
        {
            public readonly List<ElementInfo> Elements = new List<ElementInfo>();
            public readonly List<Rectangle> Passwords = new List<Rectangle>();
            public int Visited;
            public bool Unavailable;
            public bool Truncated;
        }

        public static object List()
        {
            var windows = new List<WindowInfo>();
            EnumWindows(delegate(IntPtr window, IntPtr unused)
            {
                var info = ReadWindow(window);
                if (info != null) windows.Add(info);
                return windows.Count < MaxWindowCount;
            }, IntPtr.Zero);
            return new { windows = windows };
        }

        public static object Snapshot(string id, string expectedProcessId, string expectedProcessStartTime)
        {
            long handle;
            if (!long.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out handle) || handle <= 0 ||
                (IntPtr.Size == 4 && handle > int.MaxValue))
                return Error("not_found", "Sélectionnez une fenêtre Windows valide.");

            var window = new IntPtr(handle);
            WindowInfo info = ReadWindow(window);
            object identityError = CheckIdentity(info, expectedProcessId, expectedProcessStartTime);
            if (identityError != null) return identityError;

            // UI Automation uses physical screen coordinates. Make the Win32 bounds use them too.
            IntPtr previousDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
            if (previousDpi == IntPtr.Zero) previousDpi = SetThreadDpiAwarenessContext(new IntPtr(-3));
            try
            {
                WindowRect bounds;
                if (!GetWindowRect(window, out bounds) || bounds.Width < 2 || bounds.Height < 2)
                    return Error("not_found", "La fenêtre n’est plus disponible.");
                if ((long)bounds.Width * bounds.Height > MaxNativePixels)
                    return Error("size_limit", "La fenêtre est trop grande pour être capturée. Réduisez sa taille.");

                double scale = Math.Min(1.0, MaxPreviewDimension / (double)Math.Max(bounds.Width, bounds.Height));
                int width = Math.Max(1, (int)Math.Round(bounds.Width * scale));
                int height = Math.Max(1, (int)Math.Round(bounds.Height * scale));
                double scaleX = width / (double)bounds.Width;
                double scaleY = height / (double)bounds.Height;
                var inspection = Inspect(window, bounds, scaleX, scaleY);
                identityError = CheckIdentity(ReadWindow(window), info.processId.ToString(CultureInfo.InvariantCulture),
                    info.processStartTime.HasValue ? info.processStartTime.Value.ToString(CultureInfo.InvariantCulture) : null);
                if (identityError != null) return identityError;

                using (var bitmap = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
                {
                    if (!PaintWindow(window, bitmap, RenderFullContent) && !PaintWindow(window, bitmap, 0))
                        return Error("capture_failed", "Windows ne peut pas obtenir d’image de cette fenêtre. Elle doit être ouverte et restaurée.");

                    identityError = CheckIdentity(ReadWindow(window), info.processId.ToString(CultureInfo.InvariantCulture),
                        info.processStartTime.HasValue ? info.processStartTime.Value.ToString(CultureInfo.InvariantCulture) : null);
                    if (identityError != null) return identityError;

                    if (inspection.Passwords.Count > 0)
                    {
                        using (var graphics = Graphics.FromImage(bitmap))
                            foreach (var password in inspection.Passwords) graphics.FillRectangle(Brushes.Black, password);
                    }

                    string image = EncodeImage(bitmap, width, height);
                    return new
                    {
                        id = info.id,
                        title = info.title,
                        processName = info.processName,
                        processId = info.processId,
                        processStartTime = info.processStartTime,
                        width = width,
                        height = height,
                        image = image,
                        elements = inspection.Elements,
                        automationAvailable = !inspection.Unavailable,
                        truncated = inspection.Truncated
                    };
                }
            }
            finally
            {
                if (previousDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(previousDpi);
            }
        }

        private static object Error(string code, string message)
        {
            return new { code = code, error = message };
        }

        private static object CheckIdentity(WindowInfo info, string expectedProcessId, string expectedProcessStartTime)
        {
            if (info == null) return Error("not_found", "La fenêtre a été fermée ou réduite. Ouvrez-la puis actualisez.");
            int processId;
            long start;
            if ((!String.IsNullOrEmpty(expectedProcessId) &&
                    (!int.TryParse(expectedProcessId, NumberStyles.None, CultureInfo.InvariantCulture, out processId) ||
                    processId != info.processId)) ||
                (!String.IsNullOrEmpty(expectedProcessStartTime) &&
                    (!long.TryParse(expectedProcessStartTime, NumberStyles.None, CultureInfo.InvariantCulture, out start) ||
                    start != info.processStartTime)))
                return Error("wrong_process", "La fenêtre d’origine a changé. Sélectionnez de nouveau la fenêtre à inspecter.");
            return null;
        }

        private static WindowInfo ReadWindow(IntPtr window)
        {
            if (!IsWindow(window) || !IsWindowVisible(window) || IsIconic(window) ||
                GetAncestor(window, RootAncestor) != window)
                return null;

            int cloaked;
            if (DwmGetWindowAttribute(window, DwmCloaked, out cloaked, sizeof(int)) == 0 && cloaked != 0)
                return null;

            var title = new StringBuilder(512);
            if (GetWindowText(window, title, title.Capacity) == 0) return null;
            string displayTitle = ShortText(title.ToString(), 500);
            if (displayTitle.Length == 0) return null;

            int processId;
            if (GetWindowThreadProcessId(window, out processId) == 0 || processId <= 0) return null;
            var result = new WindowInfo
            {
                id = window.ToInt64().ToString(CultureInfo.InvariantCulture),
                title = displayTitle,
                processId = processId,
                processName = ""
            };
            try
            {
                using (var process = Process.GetProcessById(processId))
                {
                    result.processName = process.ProcessName;
                    result.processStartTime = new DateTimeOffset(process.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds();
                }
            }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
            return result;
        }

        private static bool PaintWindow(IntPtr window, Bitmap bitmap, uint flags)
        {
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.Clear(EmptyCaptureColor);
                IntPtr device = graphics.GetHdc();
                try
                {
                    if (!PrintWindow(window, device, flags)) return false;
                }
                finally { graphics.ReleaseHdc(device); }
            }

            int empty = EmptyCaptureColor.ToArgb();
            int black = Color.Black.ToArgb();
            // Sample a grid so an unrendered or black PrintWindow response does not look like a useful preview.
            for (int row = 1; row <= 13; row++)
            for (int column = 1; column <= 13; column++)
            {
                int value = bitmap.GetPixel(column * bitmap.Width / 14, row * bitmap.Height / 14).ToArgb();
                if (value != empty && value != black) return true;
            }
            return false;
        }

        private static string EncodeImage(Bitmap bitmap, int width, int height)
        {
            using (var stream = new MemoryStream())
            {
                if (bitmap.Width == width && bitmap.Height == height)
                    bitmap.Save(stream, ImageFormat.Png);
                else
                {
                    using (var smaller = new Bitmap(width, height, PixelFormat.Format24bppRgb))
                    {
                        using (var graphics = Graphics.FromImage(smaller))
                        {
                            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            graphics.DrawImage(bitmap, 0, 0, width, height);
                        }
                        smaller.Save(stream, ImageFormat.Png);
                    }
                }
                return Convert.ToBase64String(stream.ToArray());
            }
        }

        private static Inspection Inspect(IntPtr window, WindowRect bounds, double scaleX, double scaleY)
        {
            var result = new Inspection();
            try
            {
                AutomationElement root = AutomationElement.FromHandle(window);
                if (root == null) { result.Unavailable = true; return result; }
                var cache = new CacheRequest();
                foreach (var property in new AutomationProperty[] {
                    AutomationElement.NameProperty, AutomationElement.AutomationIdProperty,
                    AutomationElement.ClassNameProperty, AutomationElement.FrameworkIdProperty,
                    AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
                    AutomationElement.IsOffscreenProperty, AutomationElement.IsPasswordProperty,
                    AutomationElement.NativeWindowHandleProperty
                }) cache.Add(property);
                Walk(root, cache, result, bounds, scaleX, scaleY, "uia/window", null, 0, 0);
            }
            catch (ElementNotAvailableException) { result.Unavailable = true; }
            catch (InvalidOperationException) { result.Unavailable = true; }
            catch (UnauthorizedAccessException) { result.Unavailable = true; }
            catch (COMException) { result.Unavailable = true; }
            return result;
        }

        private static void Walk(AutomationElement parent, CacheRequest cache, Inspection result,
            WindowRect bounds, double scaleX, double scaleY, string path, string visibleParent, int depth, int level)
        {
            if (level >= 24) { result.Truncated = true; return; }
            TreeWalker walker = TreeWalker.ControlViewWalker;
            var names = new Dictionary<string, int>(StringComparer.Ordinal);
            for (AutomationElement element = walker.GetFirstChild(parent, cache); element != null;
                element = walker.GetNextSibling(element, cache))
            {
                if (++result.Visited > MaxVisitedElements || result.Elements.Count >= MaxElements)
                {
                    result.Truncated = true;
                    return;
                }

                var metadata = element.Cached;
                if (metadata.IsOffscreen) continue;
                string kind = metadata.ControlType == null
                    ? "custom" : metadata.ControlType.ProgrammaticName.Replace("ControlType.", "");
                var nativeWindow = new IntPtr(metadata.NativeWindowHandle);
                string nativeClass = WindowClass(nativeWindow, metadata.ClassName);
                string inferredKind = kind == "Pane" || kind == "Custom" ? InferNativeKind(nativeWindow, nativeClass) : null;
                if (inferredKind != null) kind = inferredKind;
                string tag;
                string fallback;
                DescribeKind(kind, out tag, out fallback);
                string automationId = ShortText(metadata.AutomationId, 120);
                string node = automationId.Length == 0 ? tag : tag + "[@id=" + Uri.EscapeDataString(automationId) + "]";
                int count;
                names.TryGetValue(node, out count);
                names[node] = ++count;
                string selector = path + "/" + node + (count > 1 ? "[" + count + "]" : "");

                Rectangle clipped = Clip(metadata.BoundingRectangle, bounds);
                bool visible = !clipped.IsEmpty;
                if (visible)
                {
                    bool password = metadata.IsPassword || (kind == "Edit" && nativeWindow != IntPtr.Zero &&
                        (GetWindowLong(nativeWindow, WindowStyleIndex) & EditPasswordStyle) != 0);
                    if (password) result.Passwords.Add(clipped);
                    string name = password || inferredKind == "Edit" ? "" : ShortText(metadata.Name, 140);
                    result.Elements.Add(new ElementInfo
                    {
                        tag = tag,
                        label = name.Length > 0 ? name : (automationId.Length > 0 && !password ? automationId : fallback),
                        text = name,
                        selector = selector,
                        automationId = automationId,
                        className = ShortText(nativeClass, 100),
                        frameworkId = ShortText(metadata.FrameworkId, 50),
                        controlType = kind,
                        rect = Scale(clipped, scaleX, scaleY),
                        parentSelector = visibleParent,
                        depth = depth
                    });
                }
                Walk(element, cache, result, bounds, scaleX, scaleY, selector,
                    visible ? selector : visibleParent, visible ? depth + 1 : depth, level + 1);
            }
        }

        private static Rectangle Clip(System.Windows.Rect rectangle, WindowRect bounds)
        {
            if (rectangle.IsEmpty || !(rectangle.Width > 0) || !(rectangle.Height > 0) ||
                Double.IsInfinity(rectangle.Width) || Double.IsInfinity(rectangle.Height))
                return Rectangle.Empty;
            double left = Math.Max(rectangle.Left, bounds.Left);
            double top = Math.Max(rectangle.Top, bounds.Top);
            double right = Math.Min(rectangle.Right, bounds.Right);
            double bottom = Math.Min(rectangle.Bottom, bounds.Bottom);
            if (!(right > left) || !(bottom > top)) return Rectangle.Empty;
            return Rectangle.FromLTRB((int)Math.Floor(left - bounds.Left), (int)Math.Floor(top - bounds.Top),
                (int)Math.Ceiling(right - bounds.Left), (int)Math.Ceiling(bottom - bounds.Top));
        }

        private static ElementRect Scale(Rectangle bounds, double scaleX, double scaleY)
        {
            int x = (int)Math.Floor(bounds.Left * scaleX);
            int y = (int)Math.Floor(bounds.Top * scaleY);
            return new ElementRect
            {
                x = x,
                y = y,
                width = (int)Math.Ceiling(bounds.Right * scaleX) - x,
                height = (int)Math.Ceiling(bounds.Bottom * scaleY) - y
            };
        }

        private static string ShortText(string value, int length)
        {
            if (String.IsNullOrWhiteSpace(value)) return "";
            value = Whitespace.Replace(value, " ").Trim();
            if (value.Length > length && Char.IsHighSurrogate(value[length - 1])) length--;
            return value.Length > length ? value.Substring(0, length) : value;
        }

        private static string WindowClass(IntPtr window, string fallback)
        {
            if (window == IntPtr.Zero) return fallback;
            var name = new StringBuilder(240);
            return GetClassName(window, name, name.Capacity) > 0 ? name.ToString() : fallback;
        }

        private static string InferNativeKind(IntPtr window, string className)
        {
            string value = (className ?? "").ToLowerInvariant();
            if (value.StartsWith("windowsforms10.", StringComparison.Ordinal))
                value = value.Split('.')[1];
            if (value == "edit" || value.StartsWith("richedit", StringComparison.Ordinal)) return "Edit";
            if (value == "combobox" || value == "comboboxex32") return "ComboBox";
            if (value == "listbox" || value == "syslistview32") return "List";
            if (value == "systreeview32") return "Tree";
            if (value == "systabcontrol32") return "Tab";
            if (value == "static") return "Text";
            if (value != "button") return null;

            int buttonStyle = window == IntPtr.Zero ? 0 : GetWindowLong(window, WindowStyleIndex) & 0x0F;
            if (buttonStyle == 2 || buttonStyle == 3 || buttonStyle == 5 || buttonStyle == 6) return "CheckBox";
            if (buttonStyle == 4 || buttonStyle == 9) return "RadioButton";
            return buttonStyle == 7 ? "Group" : "Button";
        }

        private static void DescribeKind(string kind, out string tag, out string fallback)
        {
            switch (kind)
            {
                case "Button": tag = "button"; fallback = "Bouton"; break;
                case "Edit": tag = "input"; fallback = "Champ de saisie"; break;
                case "ComboBox": tag = "select"; fallback = "Liste déroulante"; break;
                case "CheckBox": tag = "checkbox"; fallback = "Case à cocher"; break;
                case "RadioButton": tag = "radio"; fallback = "Bouton radio"; break;
                case "Hyperlink": tag = "a"; fallback = "Lien"; break;
                case "Text": tag = "text"; fallback = "Texte"; break;
                case "Image": tag = "img"; fallback = "Image"; break;
                case "MenuItem": tag = "menuitem"; fallback = "Entrée du menu"; break;
                case "Menu":
                case "MenuBar": tag = "menu"; fallback = "Menu"; break;
                case "TabItem": tag = "tab"; fallback = "Onglet"; break;
                case "Tab": tag = "tablist"; fallback = "Onglets"; break;
                case "ListItem": tag = "li"; fallback = "Élément de liste"; break;
                case "List": tag = "ul"; fallback = "Liste"; break;
                case "Table":
                case "DataGrid": tag = "table"; fallback = "Tableau"; break;
                case "DataItem": tag = "tr"; fallback = "Ligne"; break;
                case "TreeItem": tag = "treeitem"; fallback = "Élément de l’arborescence"; break;
                case "Tree": tag = "tree"; fallback = "Arborescence"; break;
                case "TitleBar": tag = "titlebar"; fallback = "Barre de titre"; break;
                case "Document": tag = "document"; fallback = "Document"; break;
                case "Slider": tag = "slider"; fallback = "Curseur"; break;
                case "Group": tag = "group"; fallback = "Groupe"; break;
                case "Pane": tag = "section"; fallback = "Panneau"; break;
                default: tag = kind.ToLowerInvariant(); fallback = "Contrôle"; break;
            }
        }
    }
}
