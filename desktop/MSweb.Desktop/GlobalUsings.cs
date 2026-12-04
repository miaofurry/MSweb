// Implicit usings are off: this project targets WPF and also references WinForms
// for the tray icon, and the two share type names (Application, Button, …).
// Everything WPF comes from here; WinForms is only reached through `WF`.
global using System;
global using System.Collections.Generic;
global using System.IO;
global using System.Linq;
global using System.Net.Http;
global using System.Text.Json;
global using System.Threading;
global using System.Threading.Tasks;
global using System.Windows;
global using System.Windows.Controls;
global using System.Windows.Media;
global using Application = System.Windows.Application;
global using UserControl = System.Windows.Controls.UserControl;
global using Button = System.Windows.Controls.Button;
global using Brush = System.Windows.Media.Brush;
global using Color = System.Windows.Media.Color;
global using MessageBox = System.Windows.MessageBox;
global using HorizontalAlignment = System.Windows.HorizontalAlignment;
global using VerticalAlignment = System.Windows.VerticalAlignment;
global using Orientation = System.Windows.Controls.Orientation;